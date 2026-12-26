//! Confinement of the installed privileged helper.
//!
//! router-applyd has to be root to program the network, and the daemons it
//! starts (pppd, hostapd, dnsmasq, Squid, inadyn) inherit whatever it may do
//! while they parse traffic from the Internet, the LAN or the radio. So the
//! helper gives up, once and for good, what none of them needs:
//!
//! - **Files** (Landlock): only the state, configuration and runtime paths in
//!   [`WRITABLE`] can be changed. Init scripts, cron, SSH keys, doas rules,
//!   programs, the firmware trust anchor, update slots and raw disks cannot.
//!   Apart from those, only [`READABLE`] can be read.
//! - **System calls** (seccomp): no kernel modules, mounts, namespaces, BPF,
//!   io_uring, keyrings, kexec or debugging of other processes; no set-ID
//!   files; only the socket families a router uses.
//! - **Capabilities**: the network and account-switching ones in
//!   [`KEPT_CAPABILITIES`] and nothing else, so no `CAP_SYS_ADMIN`,
//!   `CAP_SYS_MODULE`, `CAP_SYS_PTRACE` or `CAP_SYS_RAWIO`.
//!
//! It contains a compromised daemon; it is not a virtual machine. Whoever
//! controls a process in here still controls the network configuration, can
//! signal other processes and can write OpenRC's runtime state.
//!
//! Work that needs the full rights (kernel modules, kernel-wide settings, the
//! resolver file) happens in [`prepare_host`] first.

use std::os::fd::{AsFd, OwnedFd};
use std::sync::Mutex;

use super::runtime::{ensure_router_kernel_modules, harden_host_kernel, install_resolver_file};
use crate::errorf;
use crate::goish::errors::{Result, wrapf};
use crate::sys::{self, BpfInstruction};

// Landlock file rights (uapi/linux/landlock.h).
const WRITE_FILE: u64 = 1 << 1;
const READ_FILE: u64 = 1 << 2;
const REMOVE_DIR: u64 = 1 << 4;
const REMOVE_FILE: u64 = 1 << 5;
const MAKE_CHAR: u64 = 1 << 6;
const MAKE_DIR: u64 = 1 << 7;
const MAKE_REG: u64 = 1 << 8;
const MAKE_SOCK: u64 = 1 << 9;
const MAKE_FIFO: u64 = 1 << 10;
const MAKE_BLOCK: u64 = 1 << 11;
const MAKE_SYM: u64 = 1 << 12;
const REFER: u64 = 1 << 13;
const TRUNCATE: u64 = 1 << 14;
/// The first Landlock version that can restrict truncation (Linux 6.2).
const REQUIRED_LANDLOCK_VERSION: u32 = 3;

/// Every way to change a file or directory; each needs a matching rule.
const ALL_WRITES: u64 =
    WRITE_FILE | TRUNCATE | REMOVE_DIR | REMOVE_FILE | MAKE_CHAR | MAKE_DIR | MAKE_REG | MAKE_SOCK | MAKE_FIFO | MAKE_BLOCK | MAKE_SYM | REFER;

/// Change the content of existing files.
const CONTENT: u64 = WRITE_FILE | TRUNCATE;
/// Also create, replace and remove files, but no directories or symlinks.
const FILES: u64 = CONTENT | MAKE_REG | REMOVE_FILE | MAKE_SOCK | MAKE_FIFO;
/// A private tree: everything except device nodes.
const TREE: u64 = FILES | MAKE_DIR | REMOVE_DIR | MAKE_SYM | REFER;

/// Programs, configuration and kernel information. Everything else, such as raw
/// disks, the canonical database, update slots and home directories, cannot even
/// be read unless it is also in [`WRITABLE`].
const READABLE: [&str; 7] = ["/bin", "/sbin", "/lib", "/usr", "/etc", "/proc", "/sys"];

/// The complete list of paths that stay writable; a missing one is skipped.
const WRITABLE: &[(&str, u64)] = &[
    // Helper state and the DHCP leases.
    ("/var/lib/minimalrouter-applyd", TREE),
    ("/var/lib/minimalrouter-dhcp", TREE),
    // Generated service configuration. /etc itself stays read-only.
    ("/etc/ppp", FILES),
    ("/etc/dnsmasq.d", FILES),
    ("/etc/hostapd", FILES),
    ("/etc/inadyn", FILES),
    ("/etc/cloudflared", FILES),
    ("/etc/squid", FILES),
    // Service state and logs.
    ("/var/lib/misc", FILES),
    ("/var/cache/inadyn", TREE),
    ("/var/cache/squid", TREE),
    ("/var/log/squid", FILES),
    ("/var/log/ppp", FILES),
    // PID files and sockets live directly in /run. Directories and symlinks
    // cannot be created there: /run/modprobe.d or /run/udev/rules.d would be
    // read by root outside the confinement.
    ("/run", FILES),
    ("/run/minimalrouter", TREE),
    ("/run/minimalrouter-fault", TREE),
    ("/run/openrc", TREE),
    ("/run/dnsmasq", TREE),
    ("/run/hostapd", TREE),
    ("/run/inadyn", TREE),
    ("/run/ppp", TREE),
    ("/run/pppd", TREE),
    ("/run/squid", TREE),
    ("/run/lock", TREE),
    ("/tmp", TREE),
    // Kernel interfaces: network settings, OpenRC's service groups, terminals
    // and the PPP device. No disk, memory or console device.
    ("/proc/sys/net", CONTENT),
    ("/sys/fs/cgroup", CONTENT | MAKE_DIR | REMOVE_DIR),
    ("/dev/null", CONTENT),
    ("/dev/zero", CONTENT),
    ("/dev/full", CONTENT),
    ("/dev/random", CONTENT),
    ("/dev/urandom", CONTENT),
    ("/dev/tty", CONTENT),
    ("/dev/ptmx", CONTENT),
    ("/dev/ppp", CONTENT),
    ("/dev/rfkill", CONTENT),
    ("/dev/pts", CONTENT),
    ("/dev/shm", TREE),
];

/// Directories the helper and the service scripts create when missing, which
/// they could no longer do. Owner and mode are set by them, as before.
const SERVICE_DIRECTORIES: [&str; 16] = [
    "/run/minimalrouter",
    "/run/dnsmasq",
    "/run/hostapd",
    "/run/inadyn",
    "/run/ppp",
    "/run/pppd",
    "/run/squid",
    "/var/cache/inadyn",
    "/var/lib/minimalrouter-applyd",
    "/etc/ppp",
    "/etc/ppp/peers",
    "/etc/dnsmasq.d",
    "/etc/hostapd",
    "/etc/inadyn",
    "/etc/cloudflared",
    "/etc/squid",
];

/// Capability numbers (uapi/linux/capability.h) the network work needs:
/// ownership and permission handling for service files, switching to service
/// accounts, signalling services, network administration and limits.
const KEPT_CAPABILITIES: [u32; 11] = [
    0,  // CHOWN
    1,  // DAC_OVERRIDE
    3,  // FOWNER
    5,  // KILL
    6,  // SETGID
    7,  // SETUID
    10, // NET_BIND_SERVICE
    12, // NET_ADMIN
    13, // NET_RAW
    23, // SYS_NICE
    24, // SYS_RESOURCE
];

/// Keeps the rule targets referenced: the kernel rebuilds an unused
/// `/proc/sys` inode, and the rule on the old one would no longer match.
static RULE_TARGETS: Mutex<Vec<OwnedFd>> = Mutex::new(Vec::new());

/// Confines this process and everything it starts from now on. Must run while
/// the process is single-threaded, with `no_new_privs` already set.
pub(crate) fn confine_service() -> Result<()> {
    prepare_host()?;
    restrict_files().map_err(|e| wrapf("restrict file access", e))?;
    sys::install_syscall_filter(&syscall_filter()).map_err(|e| errorf!("restrict system calls: {}", e))?;
    let keep = KEPT_CAPABILITIES.iter().fold(0u64, |mask, capability| mask | 1 << capability);
    sys::limit_capabilities(keep).map_err(|e| errorf!("drop unused capabilities: {}", e))
}

fn prepare_host() -> Result<()> {
    ensure_router_kernel_modules();
    harden_host_kernel()?;
    install_resolver_file()?;
    // Releases before 0.5.1 kept the plan beside the firmware trust anchor.
    let _ = std::fs::remove_file("/etc/minimalrouter/qos.plan");
    for dir in SERVICE_DIRECTORIES {
        if let Err(err) = std::fs::create_dir(dir)
            && err.kind() != std::io::ErrorKind::AlreadyExists
        {
            return Err(errorf!("create {}: {}", dir, err));
        }
    }
    Ok(())
}

fn restrict_files() -> Result<()> {
    let supported = match sys::Landlock::version() {
        Ok(version) => version >= REQUIRED_LANDLOCK_VERSION,
        Err(err) if err.kind() == std::io::ErrorKind::Unsupported => false,
        Err(err) => return Err(err.into()),
    };
    if !supported {
        log::warn!("this kernel cannot restrict file access (Landlock); the helper keeps its other restrictions");
        return Ok(());
    }
    let rules = sys::Landlock::new(ALL_WRITES | READ_FILE)?;
    let mut targets = RULE_TARGETS.lock().unwrap_or_else(|e| e.into_inner());
    let readable = READABLE.iter().map(|path| (*path, READ_FILE));
    let writable = WRITABLE.iter().map(|(path, rights)| (*path, rights | READ_FILE));
    for (path, rights) in readable.chain(writable) {
        let target = match sys::open_path_reference(path) {
            Ok(target) => target,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => return Err(errorf!("open {}: {}", path, err)),
        };
        rules.allow(target.as_fd(), rights).map_err(|e| errorf!("allow {}: {}", path, e))?;
        targets.push(target);
    }
    rules.enforce()?;
    Ok(())
}

// Classic BPF opcodes (uapi/linux/bpf_common.h).
const LOAD_WORD: u16 = 0x20; // BPF_LD | BPF_W | BPF_ABS
const JUMP_IF_EQUAL: u16 = 0x15; // BPF_JMP | BPF_JEQ | BPF_K
#[cfg(target_arch = "x86_64")]
const JUMP_IF_AT_LEAST: u16 = 0x35; // BPF_JMP | BPF_JGE | BPF_K
const JUMP_IF_ANY_BIT: u16 = 0x45; // BPF_JMP | BPF_JSET | BPF_K
const RETURN: u16 = 0x06; // BPF_RET | BPF_K

const ALLOW: u32 = 0x7fff_0000; // SECCOMP_RET_ALLOW
const KILL_PROCESS: u32 = 0x8000_0000; // SECCOMP_RET_KILL_PROCESS
const FAIL_WITH: u32 = 0x0005_0000; // SECCOMP_RET_ERRNO

// Offsets into struct seccomp_data; both architectures are little-endian, so
// an argument's low word comes first.
const SYSCALL_NUMBER: u32 = 0;
const ARCHITECTURE: u32 = 4;
const fn argument(index: u32) -> u32 {
    16 + 8 * index
}

#[cfg(target_arch = "x86_64")]
const NATIVE_ARCHITECTURE: u32 = 0xc000_003e; // AUDIT_ARCH_X86_64
#[cfg(target_arch = "aarch64")]
const NATIVE_ARCHITECTURE: u32 = 0xc000_00b7; // AUDIT_ARCH_AARCH64

// The musl bindings in libc lack these two numbers on 64-bit ARM.
#[cfg(target_arch = "x86_64")]
const SYS_KEXEC_FILE_LOAD: libc::c_long = 320;
#[cfg(target_arch = "aarch64")]
const SYS_KEXEC_FILE_LOAD: libc::c_long = 294;
const SYS_FCHMODAT2: libc::c_long = 452; // the same on every architecture

/// CLONE_NEWNS, NEWCGROUP, NEWUTS, NEWIPC, NEWUSER, NEWPID and NEWNET.
const NAMESPACE_FLAGS: u32 = 0x7e02_0000;
/// S_ISUID | S_ISGID.
const SET_ID_BITS: u32 = 0o6000;
/// Terminal requests that type into somebody else's session.
const TERMINAL_INJECTION: [u32; 2] = [0x5412, 0x541c]; // TIOCSTI, TIOCLINUX
const SOCKET_FAMILIES: [i32; 6] = [libc::AF_UNIX, libc::AF_INET, libc::AF_INET6, libc::AF_NETLINK, libc::AF_PACKET, libc::AF_PPPOX];

/// System calls that always fail with `EPERM`.
const FORBIDDEN: &[libc::c_long] = &[
    // Kernel code: modules, another kernel, BPF, profiling, asynchronous I/O.
    libc::SYS_init_module,
    libc::SYS_finit_module,
    libc::SYS_delete_module,
    libc::SYS_kexec_load,
    SYS_KEXEC_FILE_LOAD,
    libc::SYS_bpf,
    libc::SYS_perf_event_open,
    libc::SYS_userfaultfd,
    libc::SYS_io_uring_setup,
    libc::SYS_io_uring_enter,
    libc::SYS_io_uring_register,
    // Other processes' memory and descriptors.
    libc::SYS_ptrace,
    libc::SYS_process_vm_readv,
    libc::SYS_process_vm_writev,
    libc::SYS_pidfd_getfd,
    // Mounts, namespaces and ways around path-based rules.
    libc::SYS_mount,
    libc::SYS_umount2,
    libc::SYS_pivot_root,
    libc::SYS_chroot,
    libc::SYS_open_tree,
    libc::SYS_move_mount,
    libc::SYS_fsopen,
    libc::SYS_fsconfig,
    libc::SYS_fsmount,
    libc::SYS_fspick,
    libc::SYS_mount_setattr,
    libc::SYS_unshare,
    libc::SYS_setns,
    libc::SYS_open_by_handle_at,
    // Kernel keyrings.
    libc::SYS_add_key,
    libc::SYS_request_key,
    libc::SYS_keyctl,
    // Machine-wide administration.
    libc::SYS_reboot,
    libc::SYS_swapon,
    libc::SYS_swapoff,
    libc::SYS_acct,
    libc::SYS_quotactl,
    libc::SYS_quotactl_fd,
    #[cfg(target_arch = "x86_64")]
    libc::SYS_iopl,
    #[cfg(target_arch = "x86_64")]
    libc::SYS_ioperm,
];

/// Calls that take a file mode, and the position of that argument.
const MODE_ARGUMENTS: &[(libc::c_long, u32)] = &[
    (libc::SYS_fchmod, 1),
    (libc::SYS_fchmodat, 2),
    (SYS_FCHMODAT2, 2),
    (libc::SYS_openat, 3),
    (libc::SYS_mknodat, 2),
    #[cfg(target_arch = "x86_64")]
    (libc::SYS_chmod, 1),
    #[cfg(target_arch = "x86_64")]
    (libc::SYS_open, 2),
    #[cfg(target_arch = "x86_64")]
    (libc::SYS_creat, 1),
    #[cfg(target_arch = "x86_64")]
    (libc::SYS_mknod, 1),
];

fn syscall_filter() -> Vec<BpfInstruction> {
    let op = |code: u16, value: u32, jump_true: u8, jump_false: u8| BpfInstruction { code, jump_true, jump_false, value };
    let load = |offset: u32| op(LOAD_WORD, offset, 0, 0);
    let ret = |action: u32| op(RETURN, action, 0, 0);
    let refuse = |errno: i32| ret(FAIL_WITH | errno as u32);

    let mut program = vec![load(ARCHITECTURE), op(JUMP_IF_EQUAL, NATIVE_ARCHITECTURE, 1, 0), ret(KILL_PROCESS), load(SYSCALL_NUMBER)];
    // The x32 variant of the x86-64 call table would bypass the numbers below.
    #[cfg(target_arch = "x86_64")]
    program.extend([op(JUMP_IF_AT_LEAST, 0x4000_0000, 0, 1), refuse(libc::EPERM)]);
    for number in FORBIDDEN {
        program.extend([op(JUMP_IF_EQUAL, *number as u32, 0, 1), refuse(libc::EPERM)]);
    }
    // These pass flags through memory, which a filter cannot read. Callers
    // fall back to the older calls checked here.
    for number in [libc::SYS_clone3, libc::SYS_openat2] {
        program.extend([op(JUMP_IF_EQUAL, number as u32, 0, 1), refuse(libc::ENOSYS)]);
    }
    let forbid_bits = |number: libc::c_long, index: u32, bits: u32| {
        [op(JUMP_IF_EQUAL, number as u32, 0, 4), load(argument(index)), op(JUMP_IF_ANY_BIT, bits, 0, 1), refuse(libc::EPERM), ret(ALLOW)]
    };
    program.extend(forbid_bits(libc::SYS_clone, 0, NAMESPACE_FLAGS));
    for (number, index) in MODE_ARGUMENTS {
        program.extend(forbid_bits(*number, *index, SET_ID_BITS));
    }
    // ioctl: request in argument 1.
    let skip = 2 + 2 * TERMINAL_INJECTION.len() as u8;
    program.extend([op(JUMP_IF_EQUAL, libc::SYS_ioctl as u32, 0, skip), load(argument(1))]);
    for request in TERMINAL_INJECTION {
        program.extend([op(JUMP_IF_EQUAL, request, 0, 1), refuse(libc::EPERM)]);
    }
    program.push(ret(ALLOW));
    // socket: family in argument 0.
    let skip = 2 + 2 * SOCKET_FAMILIES.len() as u8;
    program.extend([op(JUMP_IF_EQUAL, libc::SYS_socket as u32, 0, skip), load(argument(0))]);
    for family in SOCKET_FAMILIES {
        program.extend([op(JUMP_IF_EQUAL, family as u32, 0, 1), ret(ALLOW)]);
    }
    program.push(refuse(libc::EAFNOSUPPORT));
    program.push(ret(ALLOW));
    program
}

#[cfg(test)]
mod tests {
    use super::*;

    const EPERM: u32 = FAIL_WITH | libc::EPERM as u32;

    /// Runs the filter the way the kernel does.
    fn verdict(architecture: u32, number: u32, arguments: [u64; 6]) -> u32 {
        let program = syscall_filter();
        assert!(program.len() < 4096, "the kernel refuses longer filters");
        let word = |offset: u32| match offset {
            SYSCALL_NUMBER => number,
            ARCHITECTURE => architecture,
            _ => {
                assert!(offset >= 16 && offset.is_multiple_of(8), "only low argument words are read");
                arguments[(offset as usize - 16) / 8] as u32
            }
        };
        let (mut at, mut accumulator) = (0usize, 0u32);
        loop {
            let instruction = program[at];
            let taken = match instruction.code {
                RETURN => return instruction.value,
                LOAD_WORD => {
                    accumulator = word(instruction.value);
                    at += 1;
                    continue;
                }
                JUMP_IF_EQUAL => accumulator == instruction.value,
                JUMP_IF_ANY_BIT => accumulator & instruction.value != 0,
                0x35 => accumulator >= instruction.value,
                other => panic!("unexpected opcode {other:#x}"),
            };
            at += 1 + usize::from(if taken { instruction.jump_true } else { instruction.jump_false });
        }
    }

    fn native(number: libc::c_long, arguments: [u64; 6]) -> u32 {
        verdict(NATIVE_ARCHITECTURE, number as u32, arguments)
    }

    #[test]
    fn dangerous_system_calls_fail_and_ordinary_ones_pass() {
        for number in FORBIDDEN {
            assert_eq!(native(*number, [0; 6]), EPERM, "system call {number}");
        }
        for number in [libc::SYS_read, libc::SYS_write, libc::SYS_execve, libc::SYS_bind, libc::SYS_sendmsg, libc::SYS_kill, libc::SYS_exit_group] {
            assert_eq!(native(number, [0; 6]), ALLOW, "system call {number}");
        }
        assert_eq!(native(libc::SYS_clone3, [0; 6]), FAIL_WITH | libc::ENOSYS as u32);
        assert_eq!(native(libc::SYS_openat2, [0; 6]), FAIL_WITH | libc::ENOSYS as u32);
    }

    #[test]
    fn a_foreign_call_table_cannot_bypass_the_filter() {
        assert_eq!(verdict(0x4000_0003, libc::SYS_read as u32, [0; 6]), KILL_PROCESS); // 32-bit x86
        #[cfg(target_arch = "x86_64")]
        assert_eq!(verdict(NATIVE_ARCHITECTURE, 0x4000_0000 | libc::SYS_mount as u32, [0; 6]), EPERM);
    }

    #[test]
    fn processes_may_be_started_but_not_in_new_namespaces() {
        let fork = libc::SIGCHLD as u64;
        let thread = (libc::CLONE_VM | libc::CLONE_FS | libc::CLONE_FILES | libc::CLONE_SIGHAND | libc::CLONE_THREAD | libc::CLONE_SETTLS) as u64;
        assert_eq!(native(libc::SYS_clone, [fork, 0, 0, 0, 0, 0]), ALLOW);
        assert_eq!(native(libc::SYS_clone, [thread, 0, 0, 0, 0, 0]), ALLOW);
        for flag in [libc::CLONE_NEWNS, libc::CLONE_NEWUSER, libc::CLONE_NEWNET, libc::CLONE_NEWPID] {
            assert_eq!(native(libc::SYS_clone, [flag as u32 as u64 | fork, 0, 0, 0, 0, 0]), EPERM);
        }
    }

    #[test]
    fn no_call_can_create_a_set_id_file() {
        for (number, index) in MODE_ARGUMENTS {
            for (mode, expected) in [(0o600, ALLOW), (0o1777, ALLOW), (0o4755, EPERM), (0o2755, EPERM)] {
                let mut arguments = [0u64; 6];
                arguments[*index as usize] = mode;
                assert_eq!(native(*number, arguments), expected, "system call {number} mode {mode:o}");
            }
        }
    }

    #[test]
    fn only_router_socket_families_and_safe_terminal_requests_pass() {
        for family in SOCKET_FAMILIES {
            assert_eq!(native(libc::SYS_socket, [family as u64, 0, 0, 0, 0, 0]), ALLOW);
        }
        for family in [libc::AF_ALG, libc::AF_VSOCK, libc::AF_BLUETOOTH, libc::AF_CAN, libc::AF_TIPC] {
            assert_eq!(native(libc::SYS_socket, [family as u64, 0, 0, 0, 0, 0]), FAIL_WITH | libc::EAFNOSUPPORT as u32);
        }
        for request in TERMINAL_INJECTION {
            assert_eq!(native(libc::SYS_ioctl, [0, request as u64, 0, 0, 0, 0]), EPERM);
        }
        // libc::TCGETS is u64 on glibc x86_64 but c_int on musl, so keep the explicit cast.
        #[allow(clippy::unnecessary_cast)]
        let tcgets = libc::TCGETS as u64;
        assert_eq!(native(libc::SYS_ioctl, [0, tcgets, 0, 0, 0, 0]), ALLOW);
    }

    /// The point of the whole exercise: nothing that runs as root outside the
    /// confinement may take code or trust from a writable path.
    #[test]
    fn writable_paths_never_cover_a_trusted_location() {
        const TRUSTED: [&str; 18] = [
            "/etc/init.d/routerd",
            "/etc/conf.d/sshd",
            "/etc/doas.d/50-minimalrouter.conf",
            "/etc/crontabs/root",
            "/etc/periodic/15min/minimalrouter-logrotate",
            "/etc/modprobe.d/x.conf",
            "/etc/modules-load.d/minimalrouter.conf",
            "/etc/sysctl.d/99-minimalrouter.conf",
            "/etc/ssh/sshd_config",
            "/etc/passwd",
            "/etc/shadow",
            "/etc/minimalrouter/firmware-signing.pub",
            "/root/.ssh/authorized_keys",
            "/usr/sbin/router-applyd",
            "/var/lib/minimalrouter-update/current",
            "/var/lib/minimalrouter/minimalrouter.db",
            "/proc/sys/kernel/core_pattern",
            "/dev/vda",
        ];
        for (writable, rights) in WRITABLE {
            assert_eq!(rights & (MAKE_CHAR | MAKE_BLOCK), 0, "{writable} allows device nodes");
            for location in TRUSTED {
                assert!(!std::path::Path::new(location).starts_with(writable), "{writable} covers {location}");
            }
        }
        for location in ["/dev/vda", "/dev/mem", "/root/.ssh/id_ed25519", "/var/lib/minimalrouter/minimalrouter.db", "/var/lib/minimalrouter-update/current"] {
            let open = READABLE.iter().chain(WRITABLE.iter().map(|(path, _)| path)).find(|path| std::path::Path::new(location).starts_with(path));
            assert_eq!(open, None, "{location} is readable");
        }
        let run = WRITABLE.iter().find(|(path, _)| *path == "/run").unwrap().1;
        assert_eq!(run & (MAKE_DIR | MAKE_SYM | REFER), 0, "/run must not accept new directories or symlinks");
    }

    /// An artifact outside these lists would fail every apply, and so every boot.
    #[test]
    fn every_generated_file_has_an_existing_writable_directory() {
        let artifacts = super::super::runtime::generate_artifacts(&crate::config::default_config()).unwrap();
        assert_eq!(artifacts.len(), super::super::runtime::RESTORE_ARTIFACTS.len());
        for artifact in artifacts.values().filter(|a| a.path != "/etc/resolv.conf") {
            let dir = artifact.path.rsplit_once('/').unwrap().0;
            assert!(SERVICE_DIRECTORIES.contains(&dir), "{dir} may be missing");
            let covered = |(path, rights): &(&str, u64)| std::path::Path::new(dir).starts_with(path) && rights & FILES == FILES;
            assert!(WRITABLE.iter().any(covered), "{dir} is not writable");
        }
    }

    #[test]
    fn dropped_capabilities_include_every_route_back_to_full_root() {
        for (number, name) in
            [(8, "SETPCAP"), (16, "SYS_MODULE"), (17, "SYS_RAWIO"), (19, "SYS_PTRACE"), (21, "SYS_ADMIN"), (27, "MKNOD"), (31, "SETFCAP"), (39, "BPF")]
        {
            assert!(!KEPT_CAPABILITIES.contains(&number), "CAP_{name}");
        }
    }
}
