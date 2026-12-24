//! Gemini の API キーを、Windows の資格情報マネージャーに置く。

use windows::Win32::Foundation::ERROR_NOT_FOUND;
use windows::Win32::Security::Credentials::{
    CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW, CredWriteW,
};
use windows::core::{HSTRING, PWSTR};

/// 資格情報マネージャーに出る名前。確認用の起動では、本物のキーに触らないよう名前を分ける
fn target() -> HSTRING {
    if cfg!(test) {
        return "kotoemo/gemini-api-key/unit-test".into();
    }
    match crate::profile() {
        Some(_) => "kotoemo/gemini-api-key/test".into(),
        None => "kotoemo/gemini-api-key".into(),
    }
}

pub fn read() -> Option<String> {
    let mut found: *mut CREDENTIALW = std::ptr::null_mut();
    // SAFETY: found は成功したときだけ有効で、読み終えてから CredFree で返す
    unsafe {
        CredReadW(&target(), CRED_TYPE_GENERIC, None, &mut found).ok()?;
        let c = &*found;
        let bytes = if c.CredentialBlob.is_null() {
            Vec::new()
        } else {
            std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec()
        };
        CredFree(found.cast());
        String::from_utf8(bytes).ok().filter(|s| !s.is_empty())
    }
}

pub fn write(key: &str) -> windows::core::Result<()> {
    let name = target();
    let mut blob = key.as_bytes().to_vec();
    let credential = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(name.as_ptr().cast_mut()),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // SAFETY: name と blob は呼び出しの間生きていて、Windows は読むだけ
    unsafe { CredWriteW(&credential, 0) }
}

pub fn delete() -> windows::core::Result<()> {
    // SAFETY: 名前を渡すだけ
    match unsafe { CredDeleteW(&target(), CRED_TYPE_GENERIC, None) } {
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_key_can_be_saved_read_and_removed() {
        super::delete().unwrap();
        assert_eq!(super::read(), None);
        super::write("dummy-key").unwrap();
        assert_eq!(super::read().as_deref(), Some("dummy-key"));
        super::delete().unwrap();
        assert_eq!(super::read(), None);
        // 無いものを消しても失敗にしない
        super::delete().unwrap();
    }
}
