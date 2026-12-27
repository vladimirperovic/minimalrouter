//! Direct calls into the C library, behind safe functions. This module is the
//! only place in the crate allowed to use `unsafe` (the crate root denies it
//! everywhere else); every block states why the call is sound.
#![allow(unsafe_code)]

#[cfg(unix)]
pub use self::unix::*;

/// Overwrites `buf` with zeros in a way the optimiser cannot remove, for
/// buffers that held key material.
pub fn zeroize(buf: &mut [u8]) {
    for byte in buf.iter_mut() {
        // SAFETY: a volatile write to a valid, exclusively borrowed byte.
        unsafe { std::ptr::write_volatile(byte, 0) };
    }
    std::sync::atomic::compiler_fence(std::sync::atomic::Ordering::SeqCst);
}

/// Owns sensitive bytes and erases them on every exit, including error/unwind.
pub struct SecretBytes<T: AsMut<[u8]>>(pub T);

impl<T: AsMut<[u8]>> Drop for SecretBytes<T> {
    fn drop(&mut self) {
        zeroize(self.0.as_mut());
    }
}

/// Erases the original String allocation without making another secret copy.
pub fn zeroize_string(value: &mut String) {
    zeroize(&mut std::mem::take(value).into_bytes());
}

pub struct SecretString(pub String);

impl Drop for SecretString {
    fn drop(&mut self) {
        zeroize_string(&mut self.0);
    }
}

#[cfg(unix)]
mod unix {
    use std::ffi::{CStr, CString};
    use std::fs::File;
    use std::io;
    use std::net::Ipv4Addr;
    #[cfg(target_os = "linux")]
    use std::os::fd::OwnedFd;
    use std::os::fd::{AsRawFd, BorrowedFd, FromRawFd};
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    fn check(rc: libc::c_int) -> io::Result<()> {
        if rc == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
    }

    fn c_path(path: &str) -> io::Result<CString> {
        CString::new(path).map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "path contains a NUL byte"))
    }

    /// Blocks until at least one of `fds` is readable, hung up or in error,
    /// and returns which ones are.
    pub fn wait_readable(fds: &[BorrowedFd<'_>]) -> io::Result<Vec<bool>> {
        let mut pollfds: Vec<libc::pollfd> = fds.iter().map(|fd| libc::pollfd { fd: fd.as_raw_fd(), events: libc::POLLIN, revents: 0 }).collect();
        loop {
            // SAFETY: `pollfds` is a live, exclusively borrowed array of
            // exactly `len` pollfd structs for the duration of the call, and
            // every descriptor is kept open by the borrowed `fds`.
            let n = unsafe { libc::poll(pollfds.as_mut_ptr(), pollfds.len() as libc::nfds_t, -1) };
            if n >= 0 {
                break;
            }
            let err = io::Error::last_os_error();
            if err.kind() != io::ErrorKind::Interrupted {
                return Err(err);
            }
        }
        Ok(pollfds.iter().map(|p| p.revents & (libc::POLLIN | libc::POLLHUP | libc::POLLERR) != 0).collect())
    }

    /// Blocks until child `pid` has exited, leaving it unreaped so its
    /// process ID cannot be recycled before the owner collects it.
    pub fn wait_exit_unreaped(pid: u32) -> io::Result<()> {
        loop {
            // SAFETY: an all-zero siginfo_t is a valid value for this plain C
            // struct, and waitid only writes into the pointer we pass.
            let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
            // SAFETY: `info` is a live, exclusively borrowed siginfo_t.
            let rc = unsafe { libc::waitid(libc::P_PID, pid as libc::id_t, &mut info, libc::WEXITED | libc::WNOWAIT) };
            if rc == 0 {
                return Ok(());
            }
            let err = io::Error::last_os_error();
            if err.kind() != io::ErrorKind::Interrupted {
                return Err(err);
            }
        }
    }

    /// Sends SIGKILL to process group `pgid`; a group that is already gone
    /// is not an error.
    pub fn kill_process_group(pgid: u32) {
        let Ok(pgid) = libc::pid_t::try_from(pgid) else { return };
        if pgid <= 1 {
            return;
        }
        // SAFETY: kill has no memory-safety preconditions; a negative pid
        // addresses exactly the process group created for our own child.
        unsafe { libc::kill(-pgid, libc::SIGKILL) };
    }

    /// Sends SIGKILL to our own child `pid` that has not been reaped yet.
    pub fn kill_child(pid: u32) {
        let Ok(pid) = libc::pid_t::try_from(pid) else { return };
        if pid <= 1 {
            return;
        }
        // SAFETY: kill has no memory-safety preconditions.
        unsafe { libc::kill(pid, libc::SIGKILL) };
    }

    pub fn effective_uid() -> u32 {
        // SAFETY: geteuid has no preconditions and cannot fail.
        unsafe { libc::geteuid() }
    }

    /// (real, effective, saved) user IDs.
    #[cfg(target_os = "linux")]
    pub fn user_ids() -> [u32; 3] {
        let (mut r, mut e, mut s) = (0, 0, 0);
        // SAFETY: three valid, exclusively borrowed out pointers.
        unsafe { libc::getresuid(&mut r, &mut e, &mut s) };
        [r, e, s]
    }

    /// (real, effective, saved) user IDs. Only Linux can read the saved ID;
    /// elsewhere (development hosts) it is reported as the effective one.
    #[cfg(not(target_os = "linux"))]
    pub fn user_ids() -> [u32; 3] {
        // SAFETY: getuid and geteuid have no preconditions and cannot fail.
        let (r, e) = unsafe { (libc::getuid(), libc::geteuid()) };
        [r, e, e]
    }

    /// (real, effective, saved) group IDs.
    #[cfg(target_os = "linux")]
    pub fn group_ids() -> [u32; 3] {
        let (mut r, mut e, mut s) = (0, 0, 0);
        // SAFETY: three valid, exclusively borrowed out pointers.
        unsafe { libc::getresgid(&mut r, &mut e, &mut s) };
        [r, e, s]
    }

    /// (real, effective, saved) group IDs. Only Linux can read the saved ID;
    /// elsewhere (development hosts) it is reported as the effective one.
    #[cfg(not(target_os = "linux"))]
    pub fn group_ids() -> [u32; 3] {
        // SAFETY: getgid and getegid have no preconditions and cannot fail.
        let (r, e) = unsafe { (libc::getgid(), libc::getegid()) };
        [r, e, e]
    }

    pub fn supplementary_group_count() -> io::Result<usize> {
        // SAFETY: a zero-length query writes nothing and returns the count.
        let n = unsafe { libc::getgroups(0, std::ptr::null_mut()) };
        usize::try_from(n).map_err(|_| io::Error::last_os_error())
    }

    pub fn set_umask(mask: u32) {
        // SAFETY: umask has no preconditions and cannot fail.
        unsafe { libc::umask(mask as libc::mode_t) };
    }

    /// Makes the process non-dumpable (no core files, no ptrace by peers).
    #[cfg(target_os = "linux")]
    pub fn set_non_dumpable() -> io::Result<()> {
        // SAFETY: prctl with constant integer arguments.
        check(unsafe { libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0) })
    }

    /// The process and its children can never gain privileges through exec.
    #[cfg(target_os = "linux")]
    pub fn set_no_new_privs() -> io::Result<()> {
        // SAFETY: prctl with constant integer arguments.
        check(unsafe { libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) })
    }

    /// Hardening that only Linux offers fails closed elsewhere instead of
    /// being skipped silently.
    #[cfg(not(target_os = "linux"))]
    pub fn set_non_dumpable() -> io::Result<()> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "PR_SET_DUMPABLE needs Linux"))
    }

    /// See [`set_non_dumpable`].
    #[cfg(not(target_os = "linux"))]
    pub fn set_no_new_privs() -> io::Result<()> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "PR_SET_NO_NEW_PRIVS needs Linux"))
    }

    #[derive(Clone, Copy, Debug)]
    pub enum Limit {
        CoreFileSize,
        OpenFiles,
        Processes,
    }

    /// Sets both the soft and the hard limit.
    pub fn set_limit(limit: Limit, value: u64) -> io::Result<()> {
        let resource = match limit {
            Limit::CoreFileSize => libc::RLIMIT_CORE,
            Limit::OpenFiles => libc::RLIMIT_NOFILE,
            Limit::Processes => libc::RLIMIT_NPROC,
        };
        let rl = libc::rlimit { rlim_cur: value as libc::rlim_t, rlim_max: value as libc::rlim_t };
        // SAFETY: `rl` is a valid rlimit for the duration of the call.
        check(unsafe { libc::setrlimit(resource, &rl) })
    }

    /// Fixes PATH and removes loader and shell start-up variables.
    ///
    /// Must run during single-threaded start-up: changing the environment
    /// races with any other thread reading it.
    pub fn sanitize_environment(path: &str) {
        // SAFETY: the documented contract above; callers run this from
        // `main` before spawning threads.
        unsafe {
            std::env::set_var("PATH", path);
            for var in ["LD_PRELOAD", "LD_LIBRARY_PATH", "ENV", "BASH_ENV"] {
                std::env::remove_var(var);
            }
        }
    }

    /// Starts the child in a new session so it survives this process.
    pub fn new_session_on_exec(command: &mut Command) {
        // SAFETY: setsid is async-signal-safe, touches no memory of the
        // parent and runs in the forked child just before exec.
        unsafe {
            command.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }

    /// CommandExt::uid clears supplementary groups before giving up root.
    /// The hook runs after that drop, when setgroups would fail with EPERM.
    pub fn drop_worker_credentials(command: &mut Command, uid: u32, gid: u32) {
        command.uid(uid).gid(gid);
        // SAFETY: the child only calls getgroups and constructs raw OS errors.
        unsafe {
            command.pre_exec(|| match supplementary_group_count()? {
                0 => Ok(()),
                _ => Err(io::Error::from_raw_os_error(libc::EPERM)),
            });
        }
    }

    pub struct FsSpace {
        pub total: u64,
        pub available: u64,
    }

    /// Size and space available to unprivileged processes of the filesystem
    /// holding `path`.
    pub fn filesystem_space(path: &str) -> io::Result<FsSpace> {
        let path = c_path(path)?;
        // SAFETY: an all-zero statvfs is a valid value for this C struct.
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        // SAFETY: `path` is NUL-terminated and `stat` is a valid out pointer.
        check(unsafe { libc::statvfs(path.as_ptr(), &mut stat) })?;
        let fragment = stat.f_frsize as u64;
        Ok(FsSpace { total: stat.f_blocks as u64 * fragment, available: stat.f_bavail as u64 * fragment })
    }

    /// Opens `path` read-only without following a final symlink, creating it
    /// with `mode` when `create` is set.
    pub fn open_nofollow(path: &str, create: bool, mode: u32) -> io::Result<File> {
        let path = c_path(path)?;
        let mut flags = libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW;
        if create {
            flags |= libc::O_CREAT;
        }
        // SAFETY: `path` is NUL-terminated for the duration of the call.
        let fd = unsafe { libc::open(path.as_ptr(), flags, mode as libc::c_uint) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `fd` was just opened and is owned by nothing else.
        Ok(unsafe { File::from_raw_fd(fd) })
    }

    /// Opens a regular file through pinned directory descriptors. No path
    /// component may be a symlink, and a concurrent FIFO substitution cannot
    /// block the caller. Parent traversal is intentionally unsupported.
    pub fn open_regular_nofollow(path: &str) -> io::Result<File> {
        open_typed_nofollow(path, false)
    }

    pub fn open_directory_nofollow(path: &str) -> io::Result<File> {
        open_typed_nofollow(path, true)
    }

    /// Ownership changes apply to the checked inode, never a replacement path.
    pub fn set_file_owner(file: &File, uid: u32, gid: u32) -> io::Result<()> {
        // SAFETY: file owns a live fd for the duration of fchown.
        check(unsafe { libc::fchown(file.as_raw_fd(), uid, gid) })
    }

    fn open_typed_nofollow(path: &str, directory_only: bool) -> io::Result<File> {
        use std::os::unix::ffi::OsStrExt;
        use std::path::{Component, Path};

        let path = Path::new(path);
        let mut directory = File::open(if path.is_absolute() { "/" } else { "." })?;
        let mut names = Vec::new();
        for component in path.components() {
            match component {
                Component::Normal(name) => names.push(name),
                Component::RootDir | Component::CurDir => {}
                _ => return Err(io::Error::new(io::ErrorKind::InvalidInput, "unsafe file path")),
            }
        }
        if names.is_empty() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "missing file name"));
        }
        for (index, name) in names.iter().enumerate() {
            let last = index + 1 == names.len();
            let name = CString::new(name.as_bytes()).map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "NUL in path"))?;
            let flags = libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK | if last && !directory_only { 0 } else { libc::O_DIRECTORY };
            // SAFETY: directory owns a live fd and name is NUL-terminated.
            // No O_CREAT flag is used, so openat needs no mode argument.
            let fd = unsafe { libc::openat(directory.as_raw_fd(), name.as_ptr(), flags) };
            if fd < 0 {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: this newly opened fd has no other owner.
            let opened = unsafe { File::from_raw_fd(fd) };
            if last {
                let meta = opened.metadata()?;
                if !(if directory_only { meta.is_dir() } else { meta.is_file() }) {
                    return Err(io::Error::new(io::ErrorKind::InvalidInput, "unexpected file type"));
                }
                return Ok(opened);
            }
            directory = opened;
        }
        unreachable!("nonempty component list")
    }

    pub fn page_size() -> u64 {
        // SAFETY: sysconf has no preconditions.
        let size = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
        if size > 0 { size as u64 } else { 4096 }
    }

    /// Every IPv4 address assigned to a local interface, as (name, address).
    pub fn interface_ipv4_addresses() -> io::Result<Vec<(String, Ipv4Addr)>> {
        let mut head: *mut libc::ifaddrs = std::ptr::null_mut();
        // SAFETY: `head` is a valid out pointer; on success the list is ours
        // until freeifaddrs below.
        check(unsafe { libc::getifaddrs(&mut head) })?;
        let mut found = Vec::new();
        let mut cursor = head;
        // SAFETY: `as_ref` returns None for the null that ends the list; every
        // other pointer was produced by getifaddrs and its entries stay valid
        // until freeifaddrs.
        while let Some(entry) = unsafe { cursor.as_ref() } {
            // SAFETY: ifa_addr is either null (as_ref gives None) or points at a
            // sockaddr that stays valid until freeifaddrs; its family says
            // which concrete type it is, so for AF_INET it is a sockaddr_in.
            // ifa_name is a NUL-terminated string owned by the list.
            // The closure stays lazy on purpose: `.and(..)` would build a
            // `&sockaddr_in` for every address family, not only AF_INET.
            #[allow(clippy::unnecessary_lazy_evaluations)]
            let ipv4 = unsafe { entry.ifa_addr.as_ref() }
                .filter(|addr| i32::from(addr.sa_family) == libc::AF_INET)
                .and_then(|_| unsafe { (entry.ifa_addr as *const libc::sockaddr_in).as_ref() });
            if let (Some(sin), false) = (ipv4, entry.ifa_name.is_null()) {
                let name = unsafe { CStr::from_ptr(entry.ifa_name) }.to_string_lossy().into_owned();
                found.push((name, Ipv4Addr::from(u32::from_be(sin.sin_addr.s_addr))));
            }
            cursor = entry.ifa_next;
        }
        // SAFETY: `head` came from getifaddrs and is freed exactly once.
        unsafe { libc::freeifaddrs(head) };
        Ok(found)
    }

    /// Whether the kernel considers the system clock synchronised.
    #[cfg(target_os = "linux")]
    pub fn clock_synchronized() -> bool {
        // SAFETY: an all-zero timex (modes = 0) only reads the clock state.
        let mut timex: libc::timex = unsafe { std::mem::zeroed() };
        // SAFETY: `timex` is a valid, exclusively borrowed timex.
        let state = unsafe { libc::adjtimex(&mut timex) };
        state >= 0 && state != libc::TIME_ERROR
    }

    #[derive(Clone, Copy, Debug)]
    pub struct PeerCredentials {
        pub pid: i32,
        pub uid: u32,
        pub gid: u32,
    }

    /// The kernel-verified identity of the process at the other end of a
    /// Unix socket.
    #[cfg(target_os = "linux")]
    pub fn peer_credentials(stream: &std::os::unix::net::UnixStream) -> io::Result<PeerCredentials> {
        let mut cred = libc::ucred { pid: 0, uid: 0, gid: 0 };
        let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
        // SAFETY: `cred` and `len` are valid out pointers sized for ucred,
        // which is what SO_PEERCRED writes.
        check(unsafe { libc::getsockopt(stream.as_raw_fd(), libc::SOL_SOCKET, libc::SO_PEERCRED, &mut cred as *mut _ as *mut libc::c_void, &mut len) })?;
        Ok(PeerCredentials { pid: cred.pid, uid: cred.uid, gid: cred.gid })
    }

    #[cfg(target_os = "linux")]
    #[repr(C)]
    struct CapHeader {
        version: u32,
        pid: i32,
    }

    #[cfg(target_os = "linux")]
    #[repr(C)]
    #[derive(Default, Clone, Copy, PartialEq)]
    struct CapData {
        effective: u32,
        permitted: u32,
        inheritable: u32,
    }

    #[cfg(target_os = "linux")]
    const CAPABILITY_VERSION_3: u32 = 0x2008_0522;

    /// Whether this process holds no capabilities at all.
    #[cfg(target_os = "linux")]
    pub fn has_no_capabilities() -> io::Result<bool> {
        let mut header = CapHeader { version: CAPABILITY_VERSION_3, pid: 0 };
        let mut caps = [CapData::default(); 2];
        // SAFETY: header and the two data structs match the kernel ABI for
        // capability version 3.
        if unsafe { libc::syscall(libc::SYS_capget, &mut header, caps.as_mut_ptr()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(caps == [CapData::default(); 2])
    }

    /// Clears the capability sets and the ambient set.
    #[cfg(target_os = "linux")]
    pub fn drop_all_capabilities() -> io::Result<()> {
        let mut header = CapHeader { version: CAPABILITY_VERSION_3, pid: 0 };
        let caps = [CapData::default(); 2];
        // SAFETY: header and the two data structs match the kernel ABI for
        // capability version 3.
        if unsafe { libc::syscall(libc::SYS_capset, &mut header, caps.as_ptr()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: prctl with constant integer arguments.
        check(unsafe { libc::prctl(libc::PR_CAP_AMBIENT, libc::PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0) })
    }

    /// Reduces the bounding, permitted, effective and inheritable sets of the
    /// calling thread to `keep` (a bit per capability number) and clears the
    /// ambient set. Children cannot get a dropped capability back.
    #[cfg(target_os = "linux")]
    pub fn limit_capabilities(keep: u64) -> io::Result<()> {
        for capability in 0..64u64 {
            // SAFETY: prctl with integer arguments only.
            if unsafe { libc::prctl(libc::PR_CAPBSET_READ, capability, 0, 0, 0) } < 0 {
                break; // past the last capability this kernel knows
            }
            if keep & (1 << capability) == 0 {
                // SAFETY: prctl with integer arguments only.
                check(unsafe { libc::prctl(libc::PR_CAPBSET_DROP, capability, 0, 0, 0) })?;
            }
        }
        // SAFETY: prctl with constant integer arguments.
        check(unsafe { libc::prctl(libc::PR_CAP_AMBIENT, libc::PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0) })?;
        let mut header = CapHeader { version: CAPABILITY_VERSION_3, pid: 0 };
        let mut caps = [CapData::default(); 2];
        // SAFETY: header and the two data structs match the kernel ABI for
        // capability version 3.
        if unsafe { libc::syscall(libc::SYS_capget, &mut header, caps.as_mut_ptr()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        for (word, data) in caps.iter_mut().enumerate() {
            let mask = (keep >> (32 * word)) as u32;
            data.effective &= mask;
            data.permitted &= mask;
            data.inheritable &= mask;
        }
        // SAFETY: as for capget above; the kernel only reads the data.
        if unsafe { libc::syscall(libc::SYS_capset, &mut header, caps.as_ptr()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// One classic BPF instruction, laid out as the kernel's `sock_filter`.
    #[cfg(target_os = "linux")]
    #[repr(C)]
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct BpfInstruction {
        pub code: u16,
        pub jump_true: u8,
        pub jump_false: u8,
        pub value: u32,
    }

    /// Installs a system-call filter on the calling thread. It is inherited by
    /// every later thread and child and cannot be removed; `no_new_privs` must
    /// already be set.
    #[cfg(target_os = "linux")]
    pub fn install_syscall_filter(program: &[BpfInstruction]) -> io::Result<()> {
        #[repr(C)]
        struct Program {
            len: libc::c_ushort,
            filter: *const BpfInstruction,
        }
        let len = libc::c_ushort::try_from(program.len()).map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "system-call filter is too long"))?;
        let program = Program { len, filter: program.as_ptr() };
        // SAFETY: `program` matches the kernel's sock_fprog and points at
        // `len` instructions that outlive the call; the kernel copies them.
        check(unsafe { libc::prctl(libc::PR_SET_SECCOMP, libc::SECCOMP_MODE_FILTER, &program as *const Program, 0, 0) })
    }

    /// A Landlock ruleset under construction. Nothing is restricted until
    /// [`Landlock::enforce`].
    #[cfg(target_os = "linux")]
    pub struct Landlock(OwnedFd);

    #[cfg(target_os = "linux")]
    impl Landlock {
        /// The Landlock version of the running kernel; `Unsupported` when the
        /// kernel was built or booted without it.
        pub fn version() -> io::Result<u32> {
            const CREATE_RULESET_VERSION: u32 = 1;
            // SAFETY: a null attribute with size 0 and this flag only queries
            // the version.
            let rc = unsafe { libc::syscall(libc::SYS_landlock_create_ruleset, std::ptr::null::<libc::c_void>(), 0usize, CREATE_RULESET_VERSION) };
            if rc >= 0 {
                return Ok(rc as u32);
            }
            let err = io::Error::last_os_error();
            match err.raw_os_error() {
                Some(libc::ENOSYS | libc::EOPNOTSUPP) => Err(io::Error::new(io::ErrorKind::Unsupported, "the kernel does not offer Landlock")),
                _ => Err(err),
            }
        }

        /// Starts a ruleset that denies every right in `denied` unless a rule
        /// allows it.
        pub fn new(denied: u64) -> io::Result<Landlock> {
            // SAFETY: the first field of landlock_ruleset_attr is
            // handled_access_fs; the size argument names exactly that field.
            let rc = unsafe { libc::syscall(libc::SYS_landlock_create_ruleset, &denied as *const u64, std::mem::size_of::<u64>(), 0u32) };
            if rc < 0 {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: the kernel just returned this descriptor to us alone.
            Ok(Landlock(unsafe { OwnedFd::from_raw_fd(rc as libc::c_int) }))
        }

        /// Allows `rights` on `path` and, for a directory, on everything
        /// beneath it.
        pub fn allow(&self, path: BorrowedFd<'_>, rights: u64) -> io::Result<()> {
            #[repr(C, packed)]
            struct PathBeneath {
                allowed_access: u64,
                parent_fd: i32,
            }
            const RULE_PATH_BENEATH: u32 = 1;
            let rule = PathBeneath { allowed_access: rights, parent_fd: path.as_raw_fd() };
            // SAFETY: `rule` matches the packed landlock_path_beneath_attr and
            // both descriptors stay open for the call.
            let rc = unsafe { libc::syscall(libc::SYS_landlock_add_rule, self.0.as_raw_fd(), RULE_PATH_BENEATH, &rule as *const PathBeneath, 0u32) };
            if rc == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
        }

        /// Applies the ruleset to the calling thread and everything it later
        /// starts. It cannot be lifted again.
        pub fn enforce(self) -> io::Result<()> {
            // SAFETY: a system call with a valid descriptor and no flags.
            let rc = unsafe { libc::syscall(libc::SYS_landlock_restrict_self, self.0.as_raw_fd(), 0u32) };
            if rc == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
        }
    }

    /// Opens `path` only as a reference to its inode (`O_PATH`), never
    /// following a final symlink.
    #[cfg(target_os = "linux")]
    pub fn open_path_reference(path: &str) -> io::Result<OwnedFd> {
        let path = c_path(path)?;
        // SAFETY: `path` is a valid C string; the result is checked below.
        let fd = unsafe { libc::open(path.as_ptr(), libc::O_PATH | libc::O_CLOEXEC | libc::O_NOFOLLOW) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: the kernel just returned this descriptor to us alone.
        Ok(unsafe { OwnedFd::from_raw_fd(fd) })
    }
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "requires root in a disposable Linux environment"]
    fn migration_worker_drops_ids_and_groups_before_exec() {
        let mut child = std::process::Command::new("/bin/cat");
        child.arg("/proc/self/status");
        super::drop_worker_credentials(&mut child, 65534, 65534);
        let output = child.output().unwrap();
        assert!(output.status.success());
        let status = String::from_utf8(output.stdout).unwrap();
        for label in ["Uid:", "Gid:"] {
            let ids = status.lines().find_map(|line| line.strip_prefix(label)).unwrap();
            assert_eq!(ids.split_whitespace().collect::<Vec<_>>(), ["65534"; 4]);
        }
        assert!(status.lines().any(|line| line.trim() == "Groups:"));
    }

    #[test]
    fn zeroize_clears_the_buffer() {
        let mut secret = *b"key material";
        super::zeroize(&mut secret);
        assert_eq!(secret, [0; 12]);
    }

    #[cfg(unix)]
    #[test]
    fn wait_readable_reports_the_ready_descriptor() {
        use std::io::Write;
        use std::os::fd::AsFd;
        let (idle, _idle_writer) = std::io::pipe().unwrap();
        let (ready, mut writer) = std::io::pipe().unwrap();
        writer.write_all(b"x").unwrap();
        assert_eq!(super::wait_readable(&[idle.as_fd(), ready.as_fd()]).unwrap(), vec![false, true]);
    }

    #[cfg(unix)]
    #[test]
    fn interface_addresses_include_loopback() {
        let addrs = super::interface_ipv4_addresses().unwrap();
        assert!(addrs.iter().any(|(_, ip)| ip.is_loopback()), "{addrs:?}");
    }
}
