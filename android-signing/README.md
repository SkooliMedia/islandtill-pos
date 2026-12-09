# Android signing key

`islandtill-signing.keystore.enc` is IslandTill POS's permanent Android signing key, encrypted (AES-256).
Every APK must be signed with the same key, or Android refuses to install it over the app already on a phone
(you'd have to uninstall first, which wipes that register's setup).

The build decrypts it with the repository secret `ANDROID_SIGNING_PASSPHRASE`.
Never commit the decrypted keystore or the passphrase.

Certificate SHA-256: AB:02:F1:CA:80:A6:41:65:95:0E:18:DB:A2:80:F8:FB:F5:DD:CB:07:D7:9D:40:13:85:06:26:49:53:65:AC:81
