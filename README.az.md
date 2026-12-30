# Koda Studio — Yerli AI İş Stansiyası

Pulsuz/açıq modellərlə işləyən masaüstü AI tətbiqi: **söhbət, kodlaşdırma, frontend dizayn, video**.
Electron + React + TypeScript. Windows üçün `.exe`.

> ⚖️ **Hüquqi:** Bu tətbiq müstəqildir və Anthropic ilə əlaqəli deyil. "Claude" adı, loqosu və ya
> brendi istifadə olunmur. Adı dəyişmək üçün yalnız `src/shared/branding.ts` faylını redaktə et.

---

## Tələblər
- **Node.js 20+** və npm (dev/build üçün).
- **Windows 10/11** (işə salmaq üçün).
- (İstəyə bağlı) SQLite üçün: Visual Studio Build Tools + `npm run rebuild`. Olmasa, tətbiq avtomatik
  **JSON fallback** ilə işləyir (söhbət tarixçəsi yenə lokal saxlanılır).

## Qurulma və işə salma
```bash
npm install          # asılılıqları qur
npm run dev          # inkişaf rejimi (canlı yenilənmə)
npm run build        # main/preload/renderer bundle
npm run dist:dir     # release/<ver>/win-unpacked/Koda Studio.exe (portativ)
npm run dist         # release/<ver>/Koda Studio-Setup-<ver>.exe (NSIS installer)
npm run shortcut     # Masaüstünə qısayol (.lnk) əlavə et
npm run typecheck    # TypeScript yoxlaması
npm run test:e2e     # Playwright (Electron) UI testləri — əvvəlcə `npm run build`
```

## API açarlarını hara daxil etməli
Tətbiqi aç → yuxarı sağda **⚙ Settings** → hər provayder üçün açarı yapışdır → **Saxla**.
Açarlar bu maşında **OS keychain (Windows DPAPI / Electron safeStorage)** ilə şifrələnir; kodda/repo-da
**heç vaxt** saxlanmır. Hər provayderin yanında "Açar al ↗" düyməsi rəsmi səhifəni açır.

| Provayder | Açar linki | İstifadə |
|---|---|---|
| NVIDIA NIM | https://build.nvidia.com/ | chat, coding, design (əsas) |
| OpenRouter | https://openrouter.ai/keys | chat/coding/design fallback (`:free`) |
| DeepSeek | https://platform.deepseek.com/api_keys | coding backup |
| Kling AI | https://app.klingai.com/global/dev/ | video (cloud) — açarı **`ACCESSKEY:SECRETKEY`** formatında daxil et |
| Google Veo | https://aistudio.google.com/apikey | video (cloud) — video generasiyası üçün **billing-li layihə** lazımdır (pulsuz kvota video vermir) |

### Canlı benchmark ilə seçilən modellər (2026-07, 17 model ölçüldü)
- **Söhbət/Kod (agentik):** `z-ai/glm-5.2` (agentik keyfiyyət lideri) → `mistral-large-3-675b` (452ms — ən
  sürətli) → `minimax-m3` / `deepseek-v4-pro` → `nemotron-3-super` → OpenRouter `:free` (son ehtiyat).
- **Dizayn (şəkil→kod):** `meta/llama-3.2-90b-vision-instruct` (NIM) → `phi-4-multimodal`, `nemotron-nano-vl`.
- **Video:** Google Veo (`veo-3.1-lite`) və ya Kling — hər ikisi cloud, su nişanlı/kvotalı.
- Yenidən ölçmək: `"Koda Studio.exe" --bench` (nəticə: `%APPDATA%/koda-studio/diag-bench.txt`).
- Sağlamlıq reyestri: dalbadal uğursuz model avtomatik 10 dəq kənara qoyulur (`model-health.json`).

> Bunlar `config/default-config.json`-dakı `prefer` ipuçlarıdır; tətbiq canlı `/models`-dan uyğununu seçir.
> Diaqnostika: `"release/.../win-unpacked/Koda Studio.exe" --diag` bütün seqmentləri canlı açarla yoxlayır.

### Kod agenti (işçi qovluqda işləyir)
**Kod** seqmenti agentikdir: model `list_files`/`read_file`/`write_file`/`run_command` alətləri ilə işçi
qovluqda faylları oxuyur, yaradır/dəyişir və əmr işə salır (sandbox + təsdiq daxilində). Sadəcə "React todo
tətbiqi yarat" yaz — fayllar birbaşa qovluğunda yaranır. Terminal əmrləri icra olunmadan əvvəl təsdiq soruşulur.

**Keyfiyyət qapıları:** agent .py/.js faylı yazan kimi (1) sintaksis avtomatik yoxlanılır (parse-only,
kod icra olunmur) və (2) stub detektoru boş funksiya nisbətini ölçür — problem varsa model dərhal
xəbərdarlıq alır və düzəldir. Yekun cavabda "✅ İşlək / ⚠ Natamam" hesabatı məcburidir.

## Modelləri dəyişmək (hardcode yoxdur)
Bütün model strategiyası `config/default-config.json` faylındadır. Mənbə kodda **konkret model adı yoxdur** —
tətbiq işə düşəndə hər provayderin canlı `/models` siyahısını çəkir və `prefer` açar sözlərinə görə uyğun modeli
seçir. Öz seçimini saxlamaq üçün `%APPDATA%/Koda Studio/local-config.json` yarat (default üzərinə merge olunur).

## Təhlükəsizlik modeli
- **Sandbox:** tətbiq yalnız seçdiyin **bir işçi qovluq** daxilində oxu/yaz/sil edir. `../../` (path traversal)
  və symlink qaçışları kodda bloklanır (`src/main/security/sandbox.ts`).
- **Təsdiq:** fayl silmə, **>10 fayllıq kütləvi yazı** və hər **terminal əmri** icra edilməzdən əvvəl dialoqla təsdiq
  istənilir. Auto-approve düyməsi var, **default OFF**.
- **Undo:** hər dəyişiklikdən əvvəl `.bak` backup + jurnal (`%APPDATA%/Koda Studio/backups`, `oplog.json`).
- **Şəbəkə:** yalnız konfiqdəki API domenlərinə sorğu gedir (allowlist + CSP + renderer izolyasiyası).
- **Söhbət tarixçəsi:** lokal SQLite (və ya JSON), işçi qovluqdan kənarda, buluda göndərilmir.

## Məxfilik xəbərdarlığı
Pulsuz API-lər göndərilən mesajları modellərin təkmilləşdirilməsi üçün qeydə ala bilər.
**Məxfi məlumat daxil etməyin.** (Settings və About bölmələrində də göstərilir.)

## Bilinən məhdudiyyətlər
Bax: [CHANGELOG.md](CHANGELOG.md) — "Bilinən çatışmazlıqlar".
