# 3-bosqich: do'stlar bilan o'ynash (multiplayer)

Egasining talabi (2026-12-11): «O'yinga multiplayer funksiyasini qo'sh men do'stlarim bilan
o'ynamoqchiman. Ultra mukammal qil.» Tanlovi: **Internet + LAN**.

## Qanday o'ynaladi

Bosh menyu → **02 Multiplayer**. Avval ismingizni yozing (14 harfgacha, o'yin eslab qoladi).

| Yo'l | Kim | Nima qiladi |
|---|---|---|
| **Host online** | xona egasi | Internet orqali xona ochadi. Ekranda 6 belgili kod chiqadi (masalan `K7Q·X2M`); "Copy code" bilan nusxa olib do'stga yuborasiz. |
| **Join with a code** | do'st | Kodni yozib Enter. |
| **Host on this network** | xona egasi | Bitta Wi-Fi yoki kabel, internet shart emas. Ekranda kompyuter manzili chiqadi (masalan `192.168.1.18`). |
| **Join by address** | do'st | Shu tarmoqdagi xonalar o'ng tomonda o'zi chiqadi (bosish kifoya), yoki manzilni yozib Enter. |

Xonada (lobbi):
- 8 tagacha haydovchi. Bo'sh joylarni AI to'ldiradi (**AI drivers: On/Off**).
- Xona egasi tanlaydi: **Event** (Combat, qurollar bilan yoki Pure race), **Laps** (1–5).
- Do'stlar **Ready** bosadi; xona egasi **Start race**. Kimdir tayyor bo'lmasa ham "Start anyway"
  bilan boshlash mumkin.
- **Garage**: mashina va rangni almashtirish (xonada hamma ko'radi).
- Esc: do'st uchun xonadan chiqish; xona egasi uchun ikki marta Esc xonani yopadi (birinchisi
  ogohlantiradi).

Poygada:
- Chiroqlar hamma o'yinlar trassaga yuklangach yonadi (eng sekin kompyuterni 30 s gacha kutadi).
  Hammaga bir vaqtda: xona egasining soati bo'yicha.
- Do'stlarning mashinasi ustida ismi va sog'lig'i (yashil chiziq) ko'rinadi.
- Esc poygani to'xtatmaydi (dunyo yuraveradi): menyu ochiladi, mashina sekinlashadi. "Leave race"
  poygadan chiqaradi; xona egasi chiqsa, poyga hamma uchun tugaydi.
- R (rewind) multiplayerda vaqtni orqaga qaytarmaydi: mashinani 25 m orqaga, trassaga qo'yadi,
  sog'liq o'zgarmaydi (4 s da bir marta).
- Birinchi kishi marraga yetgach, qolganlarga 45 s qoladi (hamma yetsa darhol tugaydi). Natijalar
  jonli yangilanadi, do'stlar "FRIEND" belgisi bilan. "Back to the room" xonaga qaytaradi, keyingi
  poyga shu xonada.
- Multiplayer natijalari rekordlarga yozilmaydi.

## Qanday ishlaydi (texnik)

Fayllar: `src/net/transport.js` (aloqa), `src/net/session.js` (xona, soat, xabarlar),
`src/net/netRace.js` (poyga sinxroni), `src/ui/multiplayer.js` (menyular), `desktop/lan.cjs`
(LAN markazi), `desktop/preload.cjs`.

- **Yulduz sxema**: har bir do'st faqat xona egasiga ulanadi; egasi xabarlarni boshqalarga uzatadi.
- **Online**: PeerJS 1.5.5 (ochiq server faqat tanishtiradi, keyin to'g'ridan-to'g'ri WebRTC). Ikki
  kanal: ishonchli (voqealar) va tez, tartibsiz (mashina holati, 30 marta/s).
- **LAN**: o'yin dasturining o'zida WebSocket markazi (port 47800, band bo'lsa keyingi 9 tasi) va
  UDP mayoq (47799, sekundiga bir): do'stlar xonani ro'yxatda ko'radi.
- **Kim nimani hisoblaydi**: har mashinani o'z egasi boshqaradi (o'yinchi o'z kompyuterida, AI
  xona egasida). Shikast, devor, quti, halokat, aylanalar faqat egasining o'yinida hisoblanadi;
  boshqalar effektni ko'radi.
- **Silliq harakat**: boshqa mashina oxirgi holatidan yoy bo'ylab oldinga hisoblanadi (0,35 s
  gacha), xato 6 m yoki 1,2 rad dan oshsa sakraydi, kichigi yumshoq so'nadi.
- **Qurollar**: har o'q o'z id'si bilan; o'qning tugashini birinchi ko'rgan o'yin hammaga aytadi.
  To'g'ridan-to'g'ri zarbani nishon egasi qo'llaydi va "kim urdi" xabarini yuboradi.
- **Himoya**: xona egasi kim yozganini o'zi belgilaydi (do'st boshqa mashina nomidan gapira
  olmaydi), noto'g'ri mashina yoki rang qabul qilinmaydi, ismlar takrorlanmaydi ("JALOL 2").
  Versiya boshqa bo'lsa: "Your friend has another version of the game."

## Sinovlar (2026-12-11, hammasi o'tdi)

| Sinov | Nima tekshiriladi | Natija |
|---|---|---|
| `node tools/test/net-node.mjs` | Protokol o'yinsiz: xona egasi va 2 do'st, ismlar, sozlamalar, umumiy soat (15 ms dan kam farq), start, 8 o'rinli start chizig'i, boshqa mashina nomidan otish yoki uni surish mumkin emasligi, chiqish, yopish | 20/20 |
| `mp-lan.mjs <cdpPort> <outDir>` | O'yin LAN xona ochadi, bot do'st qo'shilib aylana haydaydi va raketa otadi: chiroqlar, bir vaqtda start, do'st mashinasi qayerda chiziladi (to'g'rida 0,00 m, burilishlarda 90 % holatda 0,36 m, eng ko'pi 0,61 m), raketa (100 → 66), natijalar, ikkinchi poyga, Esc menyusi, chiqish, xonani yopish | 37/37 |
| `mp-guest.mjs` | Aksi: bot xona egasi, o'yin do'st. Ro'yxatda xona topiladi, manzil bilan qo'shiladi, AI mashinalar egasidagi joyda chiziladi (0,01 m), halokat, quti, mina, qayta tug'ilish, raketa, natijalar (DNF), xona yopilishi | 25/25 |
| `mp-online.mjs` | Internet orqali (PeerJS + WebRTC), do'st ikkinchi yengil oynada (`mp-bot.html`): xona kodi ~4 s da, kod bilan qo'shilish ~1 s, ikkala kanal ochiq, holat sekundiga ~28–30 marta, aylana, raketa, natijalar; keyin bot xona ochadi, o'yin kodni kichik harf va bo'sh joy bilan yozib qo'shiladi | 29/29 |
| `mp-layout.mjs` | Menyular va natijalar 1024x570, 1093x546, 1280x650, 1536x786, 1920x1009 o'lchamlarda: hech narsa ustma-ust tushmaydi, chetdan chiqmaydi, aylantirish kerak emas | 5 o'lcham x 6 ekran, hammasi o'tdi |
| `exe-mp.mjs 9335` | Qadoqlangan exe: LAN xona, do'st qo'shilishi, ro'yxatda xona topilishi va bosib qo'shilish, online kod | 11/11 |

Sinov oynasi: `tools/test/devwin` (`DEVWIN_SIZE`, `DEVWIN_URL`, `DEVWIN_PROFILE`), Vite
`127.0.0.1:5173`. Exe: `"desktop/release/win-unpacked/Car Show.exe" --remote-debugging-port=9335`.

**Tekshirilmagan:** ikki xil uy tarmog'idagi ikki haqiqiy kompyuter. Sinovdagi ikkala tomon bitta
kompyuterda edi (to'g'ridan-to'g'ri "host" ulanish). Router ortidagi ulanishlar uchun PeerJS'ning
STUN va ochiq TURN (relay) serverlari ishlatiladi; ular bepul va kafolatsiz.
