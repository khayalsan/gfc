// Keep selection authority in the native session. The WebView never sends a path.
use super::{MAX_BYTES, Result};
use std::{
    ffi::{OsStr, OsString},
    fs::{self, File},
    io::{Read, Write},
    path::Path,
};

#[derive(Clone)]
pub struct Metadata {
    inner: fs::Metadata,
    links: u64,
    #[cfg(windows)]
    identity: (u32, u32, u32),
}
impl std::ops::Deref for Metadata {
    type Target = fs::Metadata;
    fn deref(&self) -> &Self::Target {
        &self.inner
    }
}
impl Metadata {
    fn inspect(f: &File) -> Result<Self> {
        let inner = f.metadata().map_err(|_| "Cannot inspect file.")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            Ok(Self {
                links: inner.nlink(),
                inner,
            })
        }
        #[cfg(windows)]
        {
            use std::{mem::MaybeUninit, os::windows::io::AsRawHandle};
            use windows_sys::Win32::Storage::FileSystem::*;
            let mut info = MaybeUninit::uninit();
            if unsafe { GetFileInformationByHandle(f.as_raw_handle(), info.as_mut_ptr()) } == 0 {
                return Err("Cannot verify selected file identity.".into());
            }
            let info = unsafe { info.assume_init() };
            Ok(Self {
                inner,
                links: info.nNumberOfLinks as u64,
                identity: (
                    info.dwVolumeSerialNumber,
                    info.nFileIndexHigh,
                    info.nFileIndexLow,
                ),
            })
        }
    }
}
pub struct Selected {
    pub name: OsString,
    #[cfg(unix)]
    dir: File,
    #[cfg(windows)]
    parent: std::path::PathBuf,
    #[cfg(windows)]
    _dir: File,
}
impl Selected {
    pub fn new(path: &Path) -> Result<Self> {
        let parent = path
            .parent()
            .ok_or("Invalid config location.")?
            .canonicalize()
            .map_err(|_| "Cannot access the selected directory.")?;
        let name = path.file_name().ok_or("Invalid filename.")?.to_owned();
        #[cfg(unix)]
        {
            let dir = File::open(parent).map_err(|_| "Cannot open selected directory.")?;
            Ok(Self { name, dir })
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::*;
            let dir = fs::OpenOptions::new()
                .read(true)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
                .open(&parent)
                .map_err(|_| "Cannot open selected directory.")?;
            Ok(Self {
                name,
                parent,
                _dir: dir,
            })
        }
    }
    fn open(&self, name: &OsStr) -> Result<File> {
        #[cfg(unix)]
        {
            use rustix::fs::{Mode, OFlags, openat};
            openat(
                &self.dir,
                name,
                OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
                Mode::empty(),
            )
            .map(File::from)
            .map_err(|_| "Cannot open regular file in selected directory.".into())
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
            use windows_sys::Win32::Storage::FileSystem::*;
            let f = fs::OpenOptions::new()
                .read(true)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
                .open(self.parent.join(name))
                .map_err(|_| "Cannot open selected file.")?;
            if f.metadata()
                .map_err(|_| "Cannot inspect file.")?
                .file_attributes()
                & FILE_ATTRIBUTE_REPARSE_POINT
                != 0
            {
                return Err("Linked files are unsupported.".into());
            }
            Ok(f)
        }
    }
    pub fn snapshot(&self) -> Result<Metadata> {
        let meta = Metadata::inspect(&self.open(&self.name)?)?;
        if !meta.is_file() || meta.links != 1 || meta.len() > MAX_BYTES as u64 {
            return Err("Choose a regular JSON or TOML config up to 512 KiB.".into());
        }
        Ok(meta)
    }
    pub fn read(&self, name: &OsStr) -> Result<(String, Metadata)> {
        self.read_matching(name, None)
    }
    pub fn read_matching(
        &self,
        name: &OsStr,
        expected: Option<&Metadata>,
    ) -> Result<(String, Metadata)> {
        let f = self.open(name)?;
        let meta = Metadata::inspect(&f)?;
        if let Some(original) = expected {
            #[cfg(unix)]
            let same = {
                use std::os::unix::fs::MetadataExt;
                meta.dev() == original.dev()
                    && meta.ino() == original.ino()
                    && meta.ctime() == original.ctime()
                    && meta.ctime_nsec() == original.ctime_nsec()
            };
            #[cfg(windows)]
            let same = meta.identity == original.identity
                && meta.created().ok() == original.created().ok();
            if !same
                || meta.links != 1
                || meta.len() != original.len()
                || meta.modified().ok() != original.modified().ok()
            {
                return Err("Selected config changed. Choose it again to edit.".into());
            }
        }
        if name != self.name && meta.links != 1 {
            return Err("Linked schema associations are unsupported.".into());
        }
        if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
            return Err("Choose a regular UTF-8 file up to 512 KiB.".into());
        }
        let mut text = String::new();
        f.take(MAX_BYTES as u64 + 1)
            .read_to_string(&mut text)
            .map_err(|_| "Cannot read selected UTF-8 file.")?;
        if text.len() > MAX_BYTES {
            return Err("File exceeds 512 KiB.".into());
        }
        Ok((text, meta))
    }
    pub fn check(&self, original: &str, meta: &Metadata) -> Result<Metadata> {
        let (text, now) = self.read(&self.name)?;
        if now.links != 1 {
            return Err("Hard-linked configs cannot be replaced.".into());
        }
        #[cfg(windows)]
        if now.identity != meta.identity {
            return Err("File changed on disk. Reopen the config before applying.".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if now.dev() != meta.dev()
                || now.ino() != meta.ino()
                || now.uid() != meta.uid()
                || now.gid() != meta.gid()
                || now.mode() != meta.mode()
            {
                return Err("File identity or permissions changed. Reopen the config.".into());
            }
        }
        if now.permissions().readonly() {
            return Err("Selected config is read-only.".into());
        }
        if text != original
            || now.modified().ok() != meta.modified().ok()
            || now.created().ok() != meta.created().ok()
        {
            return Err("File changed on disk. Reopen the config before applying.".into());
        }
        Ok(now)
    }
    #[cfg(unix)]
    pub fn replace(&self, old: &str, meta: &Metadata, next: &str) -> Result<()> {
        use rustix::fs::{AtFlags, Mode, OFlags, openat, renameat, unlinkat};
        use std::os::fd::AsRawFd;
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        self.check(old, meta)?;
        if meta.mode() & 0o7000 != 0 {
            return Err("Special file modes are unsupported.".into());
        }
        #[cfg(target_os = "linux")]
        {
            let src = self.open(&self.name)?;
            // Replacing an ACL-bearing inode can broaden access. Leave special metadata to its owner.
            let attr = unsafe { libc::flistxattr(src.as_raw_fd(), std::ptr::null_mut(), 0) };
            if attr > 0
                || attr < 0 && std::io::Error::last_os_error().raw_os_error() != Some(libc::ENOTSUP)
            {
                return Err(
                    "This file has extended attributes. Edit it in its owning application.".into(),
                );
            }
        }
        let tmp = format!(".gfc-{}.tmp", uuid::Uuid::new_v4());
        let fd = openat(
            &self.dir,
            tmp.as_str(),
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC,
            Mode::RUSR | Mode::WUSR,
        )
        .map_err(|_| "Cannot create a temporary file in the selected directory.")?;
        let result = (|| {
            let mut f = File::from(fd);
            let created = f.metadata().map_err(|_| "Cannot inspect temporary file.")?;
            if created.uid() != meta.uid() {
                return Err("Cannot preserve file ownership.".into());
            }
            if created.gid() != meta.gid()
                && unsafe { libc::fchown(f.as_raw_fd(), u32::MAX, meta.gid()) } != 0
            {
                return Err("Cannot preserve the file group.".into());
            }
            #[cfg(target_os = "linux")]
            {
                // A directory default ACL can be inherited by the temporary inode.
                if unsafe { libc::fremovexattr(f.as_raw_fd(), c"system.posix_acl_access".as_ptr()) }
                    != 0
                    && !matches!(
                        std::io::Error::last_os_error().raw_os_error(),
                        Some(libc::ENODATA | libc::ENOTSUP)
                    )
                {
                    return Err("Cannot preserve file access permissions.".into());
                }
            }
            #[cfg(target_os = "macos")]
            {
                let src = self.open(&self.name)?;
                if unsafe {
                    libc::fcopyfile(
                        src.as_raw_fd(),
                        f.as_raw_fd(),
                        std::ptr::null_mut(),
                        libc::COPYFILE_SECURITY | libc::COPYFILE_XATTR,
                    )
                } != 0
                {
                    return Err("Cannot preserve file metadata.".into());
                }
            }
            f.write_all(next.as_bytes())
                .and_then(|_| f.set_permissions(fs::Permissions::from_mode(meta.mode() & 0o777)))
                .and_then(|_| f.sync_all())
                .map_err(|_| "Cannot prepare the replacement file.")?;
            self.check(old, meta)?;
            renameat(&self.dir, tmp.as_str(), &self.dir, &self.name)
                .map_err(|_| "Cannot replace the selected file.")?;
            Ok(())
        })();
        if result.is_err() {
            let _ = unlinkat(&self.dir, tmp.as_str(), AtFlags::empty());
        }
        result
    }
    #[cfg(windows)]
    pub fn replace(&self, old: &str, meta: &Metadata, next: &str) -> Result<()> {
        use std::os::windows::{
            ffi::OsStrExt,
            fs::MetadataExt,
            io::{AsRawHandle, FromRawHandle},
        };
        use windows_sys::Win32::{
            Foundation::INVALID_HANDLE_VALUE, Security::*, Storage::FileSystem::*,
        };
        self.check(old, meta)?;
        if meta.file_attributes() & FILE_ATTRIBUTE_ENCRYPTED != 0 {
            return Err("Encrypted files require their owning application.".into());
        }
        let wide = |p: &Path| {
            p.as_os_str()
                .encode_wide()
                .chain(Some(0))
                .collect::<Vec<u16>>()
        };
        // Supply the original discretionary ACL at creation, before writing any config bytes.
        let original = self.open(&self.name)?;
        let mut bytes = 0;
        unsafe {
            GetKernelObjectSecurity(
                original.as_raw_handle(),
                DACL_SECURITY_INFORMATION,
                std::ptr::null_mut(),
                0,
                &mut bytes,
            )
        };
        if bytes == 0 || bytes > 1024 * 1024 {
            return Err("Cannot read file access permissions.".into());
        }
        let mut descriptor = vec![0u32; (bytes as usize).div_ceil(4)];
        let sd = descriptor.as_mut_ptr().cast();
        if unsafe {
            GetKernelObjectSecurity(
                original.as_raw_handle(),
                DACL_SECURITY_INFORMATION,
                sd,
                bytes,
                &mut bytes,
            )
        } == 0
            || unsafe { SetSecurityDescriptorControl(sd, SE_DACL_PROTECTED, SE_DACL_PROTECTED) }
                == 0
        {
            return Err("Cannot preserve file access permissions.".into());
        }
        let security = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd,
            bInheritHandle: 0,
        };
        let mut tmp = tempfile::Builder::new()
            .prefix(".gfc-")
            .make_in(&self.parent, |path| {
                let h = unsafe {
                    CreateFileW(
                        wide(path).as_ptr(),
                        FILE_GENERIC_WRITE,
                        0,
                        &security,
                        CREATE_NEW,
                        FILE_ATTRIBUTE_NORMAL,
                        std::ptr::null_mut(),
                    )
                };
                if h == INVALID_HANDLE_VALUE {
                    Err(std::io::Error::last_os_error())
                } else {
                    Ok(unsafe { File::from_raw_handle(h) })
                }
            })
            .map_err(|_| "Cannot create a private replacement file.")?;
        tmp.write_all(next.as_bytes())
            .and_then(|_| tmp.as_file().sync_all())
            .map_err(|_| "Cannot prepare replacement file.")?;
        let temp = tmp.into_temp_path();
        let target = wide(&self.parent.join(&self.name));
        let source = wide(&temp);
        self.check(old, meta)?;
        if unsafe {
            ReplaceFileW(
                target.as_ptr(),
                source.as_ptr(),
                std::ptr::null(),
                0,
                std::ptr::null(),
                std::ptr::null(),
            )
        } == 0
        {
            return Err(
                "Windows could not replace the selected file with its permissions intact.".into(),
            );
        }
        Ok(())
    }
}
