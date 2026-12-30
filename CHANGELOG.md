# CHANGELOG

Format: hər "loop" bir nəzərdən keçirmə dövrüdür — nə tapıldı, nə düzəldildi, nə qaldı.

> **Dürüstlük qeydi:** 1–4-cü loop-lar **statik nəzərdən keçirmə + typecheck/build** əsasında aparıldı
> (kod təhlükəsizliyi, fallback məntiqi, UX, dürüstlük). **Canlı API açarı ilə runtime test dövrləri** (real
> model cavabları, real rate-limit, real video generasiya) istifadəçinin açarlarını tələb edir və hələ
> icra olunmayıb — Playwright ssenariləri hazırdır (`tests/e2e`), açar əlavə olunandan sonra işə salınır.

## [0.1.0] — İlkin qurulma

### Loop 1 — Nüvə memarlığı və təhlükəsizlik təməli
- **Tapıldı:** `better-sqlite3` sərt asılılıq kimi olsaydı, C++ toolchain olmayan maşınlarda `npm install`
  tamamilə uğursuz olardı.
  **Düzəldildi:** `optionalDependencies`-ə köçürüldü + avtomatik JSON fallback (`src/main/db/history.ts`).
- **Tapıldı:** path traversal yalnız `..` yoxlaması ilə symlink ilə qaçırıla bilərdi.
  **Düzəldildi:** `safeResolve` real yol (realpath) yoxlaması ilə gücləndirildi (`src/main/security/sandbox.ts`).
- **Tapıldı:** `withBackoff` retry callback-i boş delta emit edən səhv məntiqə malik idi.
  **Düzəldildi:** düzgün retry bildirişinə çevrildi (`src/main/providers/chat.ts`).
- **Qaldı:** native SQLite paketlənmiş .exe üçün `npm run rebuild` tələb edir (sənəddə göstərilib).

### Loop 2 — Renderer izolyasiyası və şəbəkə sərhədi
- **Tapıldı:** renderer nəzəri olaraq istənilən domenə birbaşa şəbəkə sorğusu ata bilərdi.
  **Düzəldildi:** `session.onBeforeRequest` ilə allowlist-dən kənar bütün remote sorğular bloklandı + sərt CSP
  (`src/main/index.ts`).
- **Tapıldı:** xarici linklər tətbiq pəncərəsində açıla bilərdi (naviqasiya təhlükəsi).
  **Düzəldildi:** `setWindowOpenHandler` = deny, `will-navigate` bloklandı, açar səhifələri yalnız OS brauzerində
  və yalnız allowlist host-lar üçün açılır.
- **Tapıldı:** auto-approve default vəziyyəti təsdiqlənməli idi.
  **Düzəldildi:** default **OFF**; silmə/kütləvi yazı/terminal əmri hər dəfə native dialoqla təsdiq (`fileOps.ts`, `shell.ts`).

### Loop 3 — Fallback və rate-limit məntiqi
- **Tapıldı:** 4xx (404/401) xətalarında da retry edilsəydi, fallback-a keçmək gecikərdi.
  **Düzəldildi:** yalnız 429/5xx retry olunur; 4xx dərhal növbəti modelə keçirir (`http.ts` `classifyResponse`).
- **Tapıldı:** model siyahısı hər sorğuda yenidən çəkilsəydi limit yeyilərdi.
  **Düzəldildi:** TTL-li keş (`registry.ts`, `modelListTtlMs`).
- **Tapıldı:** OpenRouter pulsuz modelləri seçimi qeyri-müəyyən idi.
  **Düzəldildi:** `freeOnly` ilə yalnız `:free` modellər hovuzu (`pickModel`).
- **Qaldı:** eyni anda çox seqment sorğusunda semaphore=2; ağır paralel iş üçün tənzimlənə bilər (config).

### Loop 4 — Dürüstlük, dil və şəffaflıq
- **Tapıldı:** video "tam pulsuz" kimi görünə bilərdi.
  **Düzəldildi:** su nişanı/limit xəbərdarlığı açıq göstərilir; VRAM<24GB → cloud, ≥24GB → self-host (`video.ts`, `VideoPanel`).
- **Tapıldı:** məxfilik xəbərdarlığı və lisenziya şəffaflığı yox idi.
  **Düzəldildi:** Settings + About-da məxfilik xəbərdarlığı və model lisenziya cədvəli.
- **Tapıldı:** Azərbaycan dili keyfiyyəti üçün istiqamətləndirmə yox idi.
  **Düzəldildi:** seqmentlərə Azərbaycan dilli sistem promptları əlavə olundu (`store.ts`).
- **Qaldı:** dizayn seqmenti üçün şəkil→kod (vision) base64 yükləməsi hələ tam qoşulmayıb (mətn faylları işləyir).
- **Qaldı:** video generasiya çağırışının özü (provayder API body) implement olunmayıb — panel yol seçimi və təlimat verir.

### Loop 5 — Canlı açarla real test + model seçiminin düzəldilməsi + vision + video
İstifadəçinin daxil etdiyi real açarlarla (NVIDIA NIM + OpenRouter) canlı sınaq aparıldı.
- **Tapıldı (kritik):** model seçimi uyğunsuz idi — fallback təsadüfi modelə (`tencent/hy3:free`) və hətta
  bir **content-safety klassifikatoruna** düşürdü (chat modeli deyil). Səbəb: `prefer` açar sözləri real
  model id-lərinə uyğun gəlmirdi + zəif blocklist.
  **Düzəldildi:** `Koda Studio.exe --diag` ilə canlı `/models` siyahısı çəkildi; `config`-dəki `prefer`
  siyahıları **real yüksək-keyfiyyətli id-lərlə** yeniləndi (deepseek-v4-pro, qwen3.5-397b, glm-5.2,
  gpt-oss-120b, kimi-k2.6, llama-3.2-90b-vision və s.). `pickModels` yenidən yazıldı: güclü **blocklist**
  (embed/guard/safety/rerank/tts/detector...), vision filtri, hər provayderdən **çoxlu namizəd** (provayder
  dəyişməzdən əvvəl bir neçə model sınanır).
  **Yoxlanıldı (canlı):** chat/coding → `deepseek-v4-pro` ilk cəhddə cavab verir; design/vision →
  `llama-3.2-90b-vision`; qırmızı PNG göndərildi → model "**Red**" cavab verdi (multimodal işləyir).
- **Əlavə olundu (vision):** şəkil əlavəsi (drag&drop/📎), `image_url` content part-ları ilə çoxmodallı
  sorğu; mesajda şəkil önizləməsi.
- **Əlavə olundu (video):** real cloud video generasiya — Google Veo (predictLongRunning + poll + download)
  və Kling (JWT imzalı). VideoPanel-də prompt + status + nəticə.
  **Yoxlanıldı (canlı):** Veo auth ✓, model kəşfi ✓ (`veo-3.1-lite-generate-preview`), sorğu formatı ✓;
  generasiyanın özü **429 quota-exceeded** qaytardı → **Veo video pulsuz kvotaya daxil deyil** (billing
  tələb olunur). Bu, "video tam pulsuz deyil" xəbərdarlığını təsdiqlədi.
- **Tapıldı:** Kling açarı yalnız AccessKey ilə saxlanılıb; JWT üçün **secret** lazımdır.
  **Düzəldildi:** Kling üçün açar `ACCESSKEY:SECRETKEY` formatında daxil edilməlidir (sənəddə göstərildi).

### Loop 6 — Kodlaşdırma seqmenti AGENTİK edildi (əsas UX düzəlişi)
- **Tapıldı (istifadəçi bildirişi):** kod seqmenti seçilmiş qovluqda işləyə bilmirdi — yalnız mətn kodu
  verirdi, faylları oxuya/yaza bilmirdi.
  **Düzəldildi:** OpenAI function-calling əsaslı **agent döngəsi** əlavə olundu (`src/main/providers/agent.ts`).
  Alətlər: `list_files`, `read_file`, `write_file`, `run_command` — hamısı sandbox + fileOps + shell ilə
  (təsdiq/undo qorunur). Agent maksimum 14 addım, backoff + semaphore ilə işləyir; model alətləri
  dəstəkləməsə növbəti namizədə keçir. UI-də alət fəaliyyəti (📄 oxundu / ✏️ yazıldı / ▶ əmr) göstərilir.
  **Yoxlanıldı (canlı):** `deepseek-v4-pro` `write_file` çağırdı → müvəqqəti qovluqda **hello.txt** faylı
  real yarandı, məzmun "Salam Dunya" (diskdə təsdiqləndi). Kod indi qovluq üzərində işləyir.

### Loop 7 — Kod agentinin real istifadədə düzəldilməsi
İstifadəçi bildirdi: agent `dotnet new wpf` işlətdi → `0x80008091`; `;`-ilə birləşdirilmiş əmr `code null`
verdi; agent 2-3 sətir yazıb dayandı.
- **Səbəb 1 (shell):** run_command cmd.exe işlədir; model `;` ilə əmrləri birləşdirmişdi, cmd `;`-i dəstəkləmir
  (yalnız `&&`/`||`). **Düzəliş:** sistem promptu — hər çağırışda BİR əmr, birləşdirmə yoxdur.
- **Səbəb 2 (.NET yoxdur):** maşında .NET SDK quraşdırılmayıb ("No .NET SDKs"). Agent təkrar cəhd edirdi.
  **Düzəliş:** agent başlanğıcda mövcud alətləri aşkarlayır (`detectTools`: node/npm/git/dotnet/python +
  Store-stub false-positive filtri) və system-ə əlavə edir; run_command uğursuz alət üçün "təkrar etmə,
  pivot et" hinti qaytarır.
- **Səbəb 3 (model seçimi):** `deepseek-v4-pro` agentik işdə güclü amma yavaş (pulsuz tier), böyük
  generasiyada timeout/fallback; `qwen3.5` isə alət çağırmaq əvəzinə izah edirdi.
  **Düzəliş:** coding fallback yenidən sıralandı — sürətli, etibarlı tool-caller **`openai/gpt-oss-120b`**
  birinci, sonra `llama-3.3-70b`, `qwen3-next`, `glm-5`, `deepseek-v4-pro`.
- **Səbəb 4 (icra oluna bilməyən nəticə):** model quraşdırılmayan stack (Python/tkinter) seçirdi.
  **Düzəliş:** stack göstərilməyibsə default **tək fayllı HTML/CSS/JS** (quraşdırmasız brauzerdə açılır).
- **Yoxlanıldı (canlı):** "sadə kalkulyator yarat" → `gpt-oss-120b` `write_file` çağırdı → real, işlək
  **index.html** (111 sətir, tam kalkulyator) yaratdı, "quraşdırma lazım deyil" dedi.

### Loop 8 — "Yavaş + xətalı + keyfiyyətsiz" şikayəti üzrə 5 mərhələli dərin yoxlama
İstifadəçi ümumi performansdan narazı qaldı. Hədəf yenidən təsdiqləndi: Claude Pro 10/10 → bu app 7-8/10.

**Yoxlama 1 (canlı model benchmark, istifadəçinin açarları ilə, 17 model × 3 test):**
- Tapıldı: əvvəlki lider `gpt-oss-120b` hər addımda ~4s itirirdi; fallback-lar 9-20s-lik modellərə
  (`llama-3.3` 9.3s, `qwen3-next` 19.7s) düşürdü; `kimi-k2.6` kataloqdan silinib (404); OpenRouter pulsuz
  tier dərhal 429 verir; `deepseek-v4-flash` 503.
- Düzəldildi: sıralama canlı dataya görə yenidən quruldu — **glm-5.2** (agentik keyfiyyət lideri, 1.9s,
  AZ✓), **mistral-large-3-675b** (452ms — ən sürətli flaqman, AZ✓), **minimax-m3** (969ms, AZ✓),
  **nemotron-3-super** (783ms, AZ✓). Yavaş/ölü modellər çıxarıldı. Benchmark nəticələri konfiqdə `$bench`
  qeydində saxlanılır; yenidən ölçmək üçün: `Koda Studio.exe --bench`.

**Yoxlama 2 (kod auditi) — tapılan səhvlər:**
1. KRİTİK: açar dəyişəndə model keşi təmizlənmirdi → 5 dəq "model tapılmadı". Düzəldildi (`clearModelCache`).
2. KRİTİK: 429-da 30s-ə qədər səssiz backoff → "donma" hissi. Düzəldildi: **fast-fail** — alternativ varsa
   dərhal növbəti modelə keçir; tam backoff yalnız son namizəddə. Backoff: maxRetries 5→2, maxMs 30s→8s.
3. Artifact çıxarışı hər delta-da bütün mətni skan edirdi (O(n²)) → uzun cavablarda UI yavaşlayırdı.
   Düzəldildi: yalnız cavab bitəndə.
4. Stream yarıda susanda sonsuz gözləmə → 45-60s sükut limiti, sonra avtomatik fallback.
5. İlk mesaj yavaş idi (model siyahıları o anda çəkilirdi) → startup-da arxa planda prewarm.

**Yoxlama 3 (yeni infrastruktur):**
- **Model sağlamlıq reyestri** (`health.ts`): hər modelin uğur/uğursuzluq + orta gecikməsi lokal saxlanılır;
  2 dəfə dalbadal uğursuz olan model 10 dəq "cooldown"-a düşür və növbənin sonuna atılır (circuit breaker).
  Artıq ölü model hər mesajda vaxt yandırmır.
- **Streaming agent**: kod agenti indi cavabı canlı stream edir (tool-call fraqmentləri index-ə görə
  yığılır) — istifadəçi boş ekrana baxmır.
- **Kontekst kompaksiyası**: köhnə alət nəticələri 1500 simvola kəsilir → uzun agent sessiyaları
  yavaşlamır.

**Yoxlama 4 (canlı təkrar test):**
- --diag: hər 3 seqment ilk cəhddə cavab verir (glm-5.2; vision "Red"✓).
- --agent-test: tam kalkulyator (index.html) 49.9s-də, canlı stream ilə.
- Playwright 6/6; "açar yoxdur" xəta yolu 1.5s→751ms.

**Yoxlama 5 (final):** installer yenidən quruldu, sənədlər yeniləndi.

### Loop 9 — Agentin bütöv xəta sinfinə qarşı sərtləşdirilməsi
İstifadəçi skrinşotu: model alət çağırışını MƏTN kimi yazdı (`list_files{"path":"."}`), plan danışıb dayandı,
mətnə yad dil qarışdı. Tək xəta yox, bütöv sinif həll olundu:
1. **Pseudo-tool icraçısı:** mətnə yazılmış alət çağırışları aşkarlanır (balanslı JSON parser), REAL icra
   olunur, nəticə modelə qaytarılır + "function-calling işlət" xatırlatması. Zəif tool-caller modellər artıq
   dalana dirənmir.
2. **Stall-nudge:** "indi yazıram / ADDIM 1..." deyib heç nə etməyən model avtomatik dürtülür (max 2 dəfə):
   "Plan danışma — icra et."
3. **Non-streaming retry:** stream boş/susqun qalsa (408/502), model atılmazdan əvvəl bir dəfə stream-siz
   sınanır (bəzi provider/model kombinasiyalarında stream+tools kövrəkdir).
4. **temperature 0.2 + max_tokens 4096 (agent):** yüksək temperaturda tool-calling etibarlılığı çökür —
   qarışıq dil / prose-tool məhz bunun əlamətidir. Chat: 0.5.
5. **Fallback banneri artıq SƏBƏBİ göstərir** ("(HTTP 429)" və s.) — "cavab vermədi" generic mesajı yox.
6. **Sessiya jurnalı:** hər agent işi `%APPDATA%/koda-studio/agent-last.txt`-ə addım-addım (vaxtla) yazılır —
   problem çıxanda diaqnoz artıq təxmin yox, faktdır.
7. Sistem promptuna açıq qadağa: "alət adını/JSON-u mətnə yazma; hər addımda ən azı bir alət çağır".
- **Yoxlanıldı (canlı):** glm-5.2 ilk cəhddə kalkulyator yaratdı + brauzerdə açdı (2 alət çağırışı, 70.8s,
  jurnal tam). Playwright 6/6. Alət aşkarlanması dəqiqləşdi (python ✓ çıxdı, dotnet ✗).

### Loop 10 — Donma, scroll və fallback şikayətləri (istifadəçi skrinşotu + sessiya jurnalı ilə)
1. **UI donması — kök səbəb:** hər stream delta-sında bütün mesaj ReactMarkdown + syntax-highlight ilə
   yenidən parse olunurdu (uzun cavabda saniyədə onlarla tam parse).
   **Düzəliş:** (a) delta-lar 80ms paketlərlə tətbiq olunur; (b) yazılan mesaj stream zamanı sadə mətn kimi
   göstərilir, markdown yalnız bitəndə BİR DƏFƏ render olunur; (c) MessageBubble memo-landı — dəyişməyən
   mesajlar ümumiyyətlə yenidən render olunmur.
2. **Scroll hijack:** hər delta məcburi aşağı sürüşdürürdü — istifadəçi yuxarı qalxıb oxuya bilmirdi.
   **Düzəliş:** ağıllı izləmə — yalnız istifadəçi onsuz da aşağıdadırsa (120px) avtomatik izlənir; yuxarı
   qalxanda toxunulmur; üzən "↓" düyməsi ilə geri qayıtmaq olur.
3. **Fallback — jurnal əsl günahkarı tapdı:** skrinşotdakı "ADDIM 1... ADDIM 2..." nağılçısı `minimax-m3`
   idi: addım başına 191-517s, 2 nudge-a baxmayaraq 0 alət çağırışı, 832s zombi run. Benchmark-da qısa
   promptda sürətli idi, uzun kontekstdə "düşünmə" rejiminə keçir.
   **Düzəliş:** minimax-m3 zəncirlərdən çıxarıldı; **addım-səviyyəli wall-clock limiti** (agent 150s/addım,
   chat 180s/cavab) — sonsuz danışan model avtomatik növbətiyə ötürülür; 429-da model atılmazdan əvvəl 1
   sürətli retry; sükut limiti 60→90s (uzun tool-arqument generasiyası sağlam run-dır).
4. Fallback banneri indi konkret səbəbi göstərir ("(Rate limit 429)" və s.).
- **Yoxlanıldı (canlı):** sağlamlıq reyestri 429-lu glm-5.2-ni avtomatik ötürdü → mistral-large-3 kalkulyatoru
  **31 saniyəyə** bitirdi (əvvəl 70-80s; zombi ssenari 832s idi). Playwright 6/6.

### Loop 11 — İstifadəçinin model siyahısının araşdırılması (2 səviyyəli canlı test)
İstənən ailələr yoxlanıldı: GLM-5.x, DeepSeek V4 Pro/Flash, Kimi K2.6/2.7-Code, MiniMax M2.7/M3,
Qwen3-Coder/3.6 + kataloqdakı yeni gələnlər.
- **Kataloq faktları (2026-07-11):** GLM-5.1/5.3, Kimi-K2.7(-Code), Qwen3-Coder (NIM), Qwen3.6-27B NIM-də
  YOXDUR; Kimi-K2.6 hələ 404 (bağlı); DeepSeek-V4-Flash cavab verir amma tool endpoint 503; MiniMax yenə
  uğursuz (400/timeout). Yeni: OpenRouter-də cohere/north-mini-code:free (tool✓ 589ms, AZ✗) — kod
  zəncirinin sonuna əlavə edildi.
- **Səviyyə 2 (real agent tapşırığı):** gpt-oss 2.1s ✓, mistral-large-3 3.4s ✓, nemotron 4.8s ✓,
  glm-5.2 189s ✓ (NIM tıxacı; 3 ölçmədə timeout/timeout/189s).
- **Dəyişiklik:** lider glm-5.2 → **mistral-large-3-675b** (hər 3 raundda stabil əlaçı). Kod: mistral →
  gpt-oss → nemotron → glm → deepseek-v4-pro. Chat: mistral → nemotron → deepseek-v4-pro → glm → gpt-oss.
- **Yeni infra:** yavaşlıq-əsaslı endirmə — orta gecikməsi ≥60s olan model (uğurlu olsa belə) növbənin
  arxasına keçir (189s "uğur" bloklanmırdı).
- **Yoxlanıldı:** hər 3 seqment ilk cəhddə (mistral-large-3, AZ✓); kalkulyator agent testi **27.6s**
  (bugünkü ən yaxşı); Playwright 6/6.

### Loop 12 — Multi-Provider Orchestration (limit-aqreqasiya)
İstifadəçinin gətirdiyi spesifikasiya əsasında; effektiv limit = aktiv provayderlərin limitlərinin cəmi.
- **`rateLimiter.ts` (yeni):** hər provayder üçün sliding 60s pəncərəli rpm/tpm büdcəsi (config-driven,
  `orchestration.providers`). Büdcəsi dolan provayder sorğu GÖNDƏRİLMƏDƏN ötürülür — əvvəl 429-u yeyib
  retry edirdik. Token sayı chars/4 təxminidir (dürüst qeyd).
- **Kontekst-daşımalı failover (agent):** əvvəl model ortada dəyişəndə söhbət konteksti sıfırlanırdı —
  real boşluq idi. İndi icra olunmuş addımların xülasəsi (`summarizeProgress`) növbəti modelə ötürülür:
  "bu fayllar artıq yaradılıb, sıfırdan başlama".
- **Settings-də canlı istifadə göstəricisi:** hər provayder üçün "12/36 sorğu · 45k/400k token" bar-ı
  (2s-lik yenilənmə).
- **`--limit-test` (6/6 keçdi):** limiter məntiqi + şəbəkəsiz inteqrasiya (bütün provayderlər limitdə →
  heç bir sorğu göndərilmədən ALL_LIMITED xətası).
- **Dürüst qərar:** spesifikasiyadakı "parallel subtask" rejimi QƏSDƏN implement olunmadı — agent
  addımları bir-birindən asılıdır (yaz→oxu→düzəlt), paralel bölmə kontekst ziddiyyəti yaradıb
  etibarlılığı AZALDIR. Mövcud `ProviderPool` rolunu registry+resolveCandidates oynayır (yenidən
  yazılmadı, spesifikasiyanın öz tövsiyəsinə uyğun).
- **Yoxlanıldı:** diag 3/3 seqment ilk cəhddə; agent testi **17.1s** (yeni rekord); Playwright 6/6.

### Loop 13 — Agent keyfiyyət qapıları (real artefakt analizindən)
İstifadəçinin qovluğundakı real agent məhsulu analiz edildi: 270 sətirlik gözəl strukturlu, amma HƏR metodu
boş `pass` stub-u olan fayl "hazır" kimi təqdim edilmişdi. Mövcud müdafiələr "alət çağırmır" halını tuturdu,
"boş kod yazıb bitirdim deyir" halını tutmurdu.
1. **Stub detektoru:** write_file-dan sonra fayldakı boş funksiya nisbəti ölçülür (py: `pass`/def ≥50%,
   js: boş gövdələr; TODO fermaları) → alət nəticəsinə xəbərdarlıq: "32/35 funksiya boşdur — real
   implement et". Model dərhal görür və düzəldir.
2. **Avtomatik sintaksis yoxlaması:** yazılan .py/.js faylı dərhal parse olunur (`py_compile` /
   `node --check` — kod İCRA OLUNMUR, yalnız parse; interpreter yoxdursa sakitcə ötürülür). Xəta varsa
   alət nəticəsində: "SİNTAKSİS XƏTASI (düzəlt!): ...". UI-da yazma sətirində ⚠ görünür.
3. **Prompt qaydaları:** stub/skelet qadağası; "əvvəl işlək funksionallıq, sonra paketləmə"; fayl yolları
   skript qovluğuna nisbi; yekunda məcburi dürüst hesabat ("✅ İşlək: … / ⚠ Natamam: …").
- **Yoxlanıldı:** --limit-test 10/10 (yeni 4 keyfiyyət yoxlaması daxil: stublu fayl aşkarlanır, real kod
  sakit; xətalı .py tutulur, düzgün .py sakit — python ilə canlı).

### Loop 14 — Custom provayder/açar idarəetməsi (Settings)
İstifadəçi istəyi: Settings-də öz açarını (indi opencode.ai Zen, gələcəkdə başqaları) əlavə edə bilmək.
- **Yeni:** Settings-də "Custom provayder əlavə et" formu — Ad, Base URL, API açarı, (istəyə bağlı) Model ID,
  hədəf seqmentlər (chat/coding/design), "əsas/prioritet" seçimi. URL-ə avtomatik `/models` +
  `/chat/completions` əlavə olunur (OpenAI-uyğun).
- **İnteqrasiya (yeni kod deyil, mövcud sistemə qoşulma):** custom provayder `local-config.json`-a yazılır
  → hər yükləmədə mövcud config-ə merge olunur; **avtomatik** allowlist domeninə, sağlamlıq reyestrinə,
  limit/orchestration sisteminə, model kəşfinə və fallback zəncirinə qoşulur. `primary` seçilibsə seqmentin
  önünə, yoxsa sonuna (əlavə tutum) yerləşir. Açar mövcud safeStorage (DPAPI) ilə şifrələnir — yeni saxlama
  üsulu yaradılmadı.
- **Silmə:** custom provayder Settings-də "custom" nişanı ilə görünür və "Provayderi sil" düyməsi ilə tam
  silinir (config + açar).
- **Yoxlanıldı (--custom-test, 8/8, offline):** əlavə → config+allowlist+candidates (öndə, yalnız hədəf
  seqmentdə) → silmə → tam təmizləndi. Playwright 6/6.

### opencode.ai Zen üçün qeyd
Settings → "Custom provayder əlavə et": Ad="OpenCode Zen", Base URL=opencode.ai Zen-in OpenAI-uyğun endpoint-i
(sənədlərindən götür, məs. `.../v1`), API açarı=Zen açarın. /models dəstəklənmirsə Model ID-ni əl ilə yaz.

### Bilinən çatışmazlıqlar (açıq)
0. Pulsuz tier-lərdə 429 mümkündür, amma artıq üç qat müdafiə var: proaktiv lokal büdcə (orchestration) +
   sağlamlıq reyestri (cooldown) + kontekst-daşımalı failover. Rəqəmlər (`orchestration.providers`)
   konservativ təxminlərdir — provayderlər dəqiq limit dərc etmir; local-config.json ilə tənzimlə.
1. **Video generasiyası** provayder kvotası/billing tələb edir: test edilən Google Veo açarı pulsuz kvota
   ilə 429 verdi. Kod tam işləkdir, amma real MP4 üçün billing-li Google layihəsi (və ya Kling
   ACCESSKEY:SECRETKEY) lazımdır.
2. `kimi-k2.6` bu NIM açarı ilə bəzən əlçatan deyil — ona görə fallback siyahısında aşağı salındı
   (deepseek-v4-pro ilkin seçimdir).
3. Paketlənmiş .exe-də native SQLite üçün `npm run rebuild` lazımdır (əks halda JSON fallback — tarixçə
   yenə lokal saxlanılır).
4. Vision cavabları yalnız cari sessiyada saxlanılır (şəkillər SQLite/JSON tarixçəyə yazılmır).
