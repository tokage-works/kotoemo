//! インストーラー（Velopack）から呼ばれたときの受け答え。
//! velopack の crate は、自動更新を入れるまで使わない。通信の部品まで付いてきて、その C のコードが
//! ビルドした PC のユーザー名を含むパスを exe に残すため。

use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RegDeleteKeyValueW};
use windows::core::w;

/// Velopack は、インストール・更新・アンインストールの途中で `--veloapp-… <版>` を付けて exe を呼び、終わるのを待つ。
/// そのときはここで終わる。窓や単一起動より前に呼ぶ
pub fn handle() {
    let mut args = std::env::args().skip(1);
    let (Some(first), Some(_version)) = (args.next(), args.next()) else {
        return;
    };
    match first.as_str() {
        "--veloapp-uninstall" => remove_autostart(),
        "--veloapp-install" | "--veloapp-updated" | "--veloapp-obsolete" => {}
        _ => return,
    }
    std::process::exit(0)
}

/// 無くなった exe を、Windows の起動時に呼ばせない。登録していなければ何も起きない
fn remove_autostart() {
    // SAFETY: 文字列は定数。値の名前は tauri-plugin-autostart が使う productName（tauri.conf.json）
    let _ = unsafe {
        RegDeleteKeyValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run"),
            w!("ことえも"),
        )
    };
}
