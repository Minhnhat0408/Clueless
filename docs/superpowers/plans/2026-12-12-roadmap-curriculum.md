# Lộ trình roadmap.sh trong app + Đợt nội dung 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Đưa toàn bộ khung lộ trình Backend và System Design của roadmap.sh vào app. Mục chưa soạn hiện mờ với nhãn "Sắp có" trong Thư viện và graph. Sau đó soạn đợt 1: ~20 bài kỹ thuật theo đúng thứ tự lộ trình và ~10 bài tiếng Nhật lấy từ hội thoại thật.

**Architecture:**
- Một topic có thể ở trạng thái **planned**: chỉ có frontmatter, chưa có thân bài, thẻ hay câu hỏi.
- Seed vẫn đưa topic planned vào DB, cột mới `topics.planned`.
- Hôm nay, chọn bài mới và cảnh báo sắp hết bài đều bỏ qua topic planned. Thư viện và graph thì hiện chúng (mờ).
- Thêm frontmatter `section` (nhóm của roadmap, ví dụ "Internet", "Databases") để graph gom bài theo nhóm, nhìn ra hình bản đồ.

**Spec:** phần "Mình hiểu ý bạn" ngay dưới đây, user đã chốt 4 điểm ngày 2026-12-12.

---

## Mình hiểu ý bạn thế này

**User đã chốt:**
- (1) Deploy chuỗi index + Thư viện lên production: **xong** (`0d09bfe`, version `1546dfc8`).
- (2) Hiện cả lộ trình, mục chưa soạn để mờ.
- (3) Ghi chú Obsidian chỉ dùng làm **tài liệu tham khảo** khi soạn bài, không nhập vào app.
- (4) Mỗi đợt khoảng **20 bài kỹ thuật + 10 bài tiếng Nhật**.

### A. Khung lộ trình

**Nguồn:**
- Thứ tự và cách nhóm lấy từ dữ liệu chính thức của roadmap.sh (`roadmap.sh/api/v1-official-roadmap/backend` và `/system-design`).
- Nội dung từng mục lấy từ `github.com/kamranahmedse/developer-roadmap/roadmaps/{backend,system-design}/content/*.md` (backend 156 mục, system-design 147 mục).

**Chọn lọc (cần bạn duyệt danh sách ở Task 2):**
- **Giữ** mục khái niệm, ví dụ: How HTTPS works, ACID, Caching, CAP theorem, Rate limiting, Message queues…
- **Gộp** các mục chỉ là sản phẩm hoặc lựa chọn thay thế vào một bài chung. Ví dụ: Apache/Nginx/Caddy thành "Web server", các ngôn ngữ thành một mục "chọn một ngôn ngữ" để bạn tự chọn, MongoDB/CouchDB/Cassandra thành "NoSQL (document / wide-column)".
- **Gộp** mục trùng giữa hai roadmap (Caching, CDN, Load balancing…) thành một bài.
- **Bỏ** mục chỉ là tên công cụ không có khái niệm riêng (Copilot, Antigravity…). Mục AI dev (agents, AI-assisted coding) giữ thành một nhóm nhỏ.

**Thứ tự:**
- Đi theo roadmap Backend từ trên xuống: Internet → OS/terminal → VCS → Relational DB → APIs → Caching → Web security → Testing → CI/CD → Design principles → Architecture → Scaling…
- Các mục System Design không trùng thì chèn ngay sau phần Backend liên quan.
- Chuỗi index hiện có nằm đúng chỗ "Database indexes" trong lộ trình.
- Vì bài mới tiếp theo luôn là bài có thứ tự nhỏ nhất mà chưa học, bài kỹ thuật kế tiếp của bạn sẽ là mục **đầu** lộ trình đã có nội dung, khả năng là "How does the internet work".

**Hiển thị:**
- Thư viện, dạng Danh sách: mục planned có chip "Sắp có" và mờ. Bấm vào mở trang tóm tắt gồm mô tả roadmap (trích dẫn) và các link tham khảo của mục đó, kèm dòng "Bài này sắp được soạn".
- Graph: node planned nhỏ và mờ. Các bài gom quanh **hub theo section** (Internet, Databases…), thay cho hub domain như hiện tại. Nút "Ẩn nhóm domain" đổi thành "Ẩn nhóm".
- Tiến độ: hiện thêm "đã soạn X / Y mục lộ trình".

### B. Đợt nội dung 1

**Kỹ thuật, khoảng 20 bài:** 20 mục planned đầu tiên theo thứ tự lộ trình (bỏ qua mục đã có bài). Viết cùng chuẩn với chuỗi index:
- 1.000–1.600 chữ, định nghĩa thuật ngữ ngay lần đầu dùng, cơ chế trước rồi mới tới lời khuyên;
- có mermaid, ví dụ thực tế;
- 8–10 thẻ, 3–5 câu test;
- liên kết `[[…]]` sang các bài liên quan.

Agent viết bài sẽ **đọc các ghi chú Obsidian liên quan của bạn** trong `~/Documents/Obsidian Vault` (Networking có 11 ghi chú, Backend, Database, Security…) để biết bạn đã viết và hiểu gì, dùng lại ví dụ của bạn. Không chép nguyên văn ghi chú vào bài.

**Tiếng Nhật, khoảng 10 bài** (chia giữa `jp-biz` và `jp-daily`):
1. **Thu mẫu câu (agent nghiên cứu, chỉ đọc):**
   - Slack: các kênh tiếng Nhật bạn tham gia;
   - Gmail: các email ghi chú họp do Gemini tạo, đọc qua chrome-live;
   - Meet Plus (`meet-plus.sun-asterisk.ai`): transcript của các session.

   Kết quả là một **danh sách mẫu câu đã ẩn danh**: chỉ giữ cấu trúc câu (〜かと思います, 一点懸念がございまして…), viết lại toàn bộ ngữ cảnh thành tình huống IT chung chung, không giữ tên người, tên khách hàng, tên dự án hay số liệu. Danh sách nằm trong thư mục làm việc bị gitignore, không commit.
2. Gom mẫu câu thành khoảng 10 chủ đề, mỗi chủ đề một bài, ví dụ: báo trễ tiến độ, xin xác nhận, đề xuất phương án, từ chối khéo, cảm ơn và nhờ vả, small talk đầu họp…
3. Mỗi bài có thẻ dạng `produce` (cho tình huống bằng tiếng Việt, bạn nói ra câu tiếng Nhật), giải thích mức độ lịch sự, và đối chiếu với từ vựng trong Anki deck của bạn.

**Quy trình mỗi đợt:**
1. Các agent viết song song: 5 agent kỹ thuật × 4 bài, 2 agent tiếng Nhật × 5 bài.
2. Một agent duyệt độc lập, sau đó một agent sửa theo kết quả duyệt.
3. **Bạn đọc ở `localhost` và nói OK**, rồi mới seed lên production.

### Không làm trong plan này

- Soạn toàn bộ khoảng 250 bài một lần. Mỗi đợt sau sẽ có plan nhỏ riêng, chỉ khác danh sách bài.
- Roadmap khác (DevOps, AWS…).
- Nhập ghi chú Obsidian vào app.

---

## Global Constraints

- Content rules: `.claude/skills/clueless-content/SKILL.md` + `authoring-rules.md`. Độ dài thân bài 1.000–1.600 chữ. Riêng bài planned không có thân bài.
- Văn bản roadmap.sh chỉ được xuất hiện ở mục `## Roadmap.sh` cuối bài, hoặc trên trang tóm tắt của mục planned (dưới dạng trích dẫn có ghi nguồn). Repo private và app nằm sau Access, theo quyết định cũ của user.
- Nội dung JP lấy từ Gmail, Slack hay Meet Plus: chỉ giữ mẫu câu. Không tên, không số liệu, không đoạn hội thoại nhiều câu, không URL hay permalink.
- Topic planned: không bao giờ được chọn làm "Bài mới", không tính vào cảnh báo sắp hết bài, không có thẻ hay câu hỏi.
- `section` là chuỗi tiếng Anh theo tên nhóm của roadmap. Hub trong graph hiện đúng tên đó.
- Mọi thay đổi giao diện giữ nguyên ngôn ngữ thiết kế hiện tại: trời thật, token `data-tone`, không thêm khung tối.

## Review Focus

1. Một topic chuyển từ planned sang có nội dung (đợt sau) phải giữ nguyên id. Seed cập nhật `planned=0`, tiến độ của user không mất. Test ở Task 1.
2. Track chỉ còn topic planned: Hôm nay không đề xuất bài nào và cảnh báo sắp hết bài hiện đúng số bài thật còn lại. Test ở Task 1.
3. Mục planned bị gộp hoặc bỏ ở đợt sau: id bị retire và không trỏ wikilink tới được. Validate bắt lỗi này. Test ở Task 1.
4. Graph với khoảng 300 node (phần lớn là planned) trên iPhone: vẫn mượt, nhãn của node planned chỉ hiện khi phóng to. Kiểm tra ở Task 3.
5. Trang tóm tắt của mục planned không có nút học hay bắt đầu, và không ghi gì vào DB. Test ở Task 3.

---

### Task 1: Topic planned + section (pipeline, DB, API)

**Files:** `src/content/schema.ts` và `compile.ts` (frontmatter `planned?: true`, `section?: string`; topic planned thì không cần body, preQuestions hay items, và không được có items), `migrations/0002_topic_planned_section.sql` (`planned INTEGER NOT NULL DEFAULT 0`, `section TEXT`), `src/content/sql.ts`, `src/worker/db/schema.ts`. Các service `today`/`lessons`/`report` (chọn bài mới bỏ qua planned; runway chỉ đếm bài thật), `library.ts` (`LibraryTopic.status` thêm `"planned"`, trả `section`; `/api/library/topics/:id` của mục planned trả `lessonMd: ""` kèm `roadmapSummary`, `cards: []`). Test core, content, worker.

- [ ] Tests:
  - validate: topic planned có body hoặc items thì lỗi;
  - Today bỏ qua planned;
  - runway không đếm planned;
  - planned → bài thật giữ id và tiến độ;
  - library trả `status:"planned"` và `section`;
  - `/api/library/topics/<planned>` không ghi DB.
- [ ] Code → typecheck, vitest, `db:migrate:local` → commit.

### Task 2: Sinh khung lộ trình (script) + bạn duyệt danh sách

**Files:** `scripts/roadmap-skeleton.ts` (chỉ chạy một lần, có thể chạy lại), `content/roadmap/curation.yaml` (quy tắc giữ, gộp, bỏ, kèm thứ tự chèn SD vào BE). Output là các thư mục `content/be|sd/<NN>-<slug>/lesson.md` dạng planned (frontmatter: id, domain, title, order, section, roadmap, sources, planned: true).

- [ ] Script đọc JSON roadmap chính thức (thứ tự theo vị trí node trên sơ đồ và nhóm theo section) cùng nội dung các node từ GitHub. Áp dụng `curation.yaml` để sinh thư mục planned. Đánh lại `order` cho cả track tech. Chuỗi index giữ id và nằm đúng vị trí "Database indexes".
- [ ] Sinh `docs/roadmap-curriculum.md`: bảng thứ tự kèm section, nguồn (BE/SD), quyết định (giữ, gộp, bỏ) và lý do.
- [ ] **Dừng: gửi bạn bảng này để duyệt** (gộp hay bỏ gì, thứ tự). Sửa `curation.yaml` theo phản hồi rồi chạy lại.
- [ ] `content:validate` pass → commit.

### Task 3: Giao diện cho mục planned + hub theo section

**Files:** `Library.tsx` (chip "Sắp có", mục mờ, nhóm theo section bên trong domain), `LibraryTopic.tsx` (trang tóm tắt của mục planned), `LibraryGraph.tsx` + `graph-layout.ts` (hub theo section; node planned r nhỏ, mờ 35%, nhãn chỉ hiện khi zoom ≥ 1.2 hoặc khi được highlight; nút "Ẩn nhóm"), `Progress.tsx` ("đã soạn X / Y mục lộ trình").

- [ ] Test core: `buildGraph` dùng hub section và topic không có section thì rơi về hub domain; node planned có `status:"planned"`.
- [ ] Chụp thử bằng chrome-live với khoảng 300 node: graph lắng trong ≤ 2 s ở khổ 1440, kéo trên khổ 390 không giật.
- [ ] Commit, review.

### Task 4: Thu mẫu câu tiếng Nhật (nghiên cứu, chỉ đọc)

- [ ] Agent đọc Slack (search các kênh tiếng Nhật trong khoảng 3 tháng gần nhất), Gmail (email ghi chú họp do Gemini tạo, qua chrome-live) và Meet Plus (`meet-plus.sun-asterisk.ai` session transcripts, qua chrome-live).
- [ ] Output nằm ở `.superpowers/…/jp-patterns.md` (gitignore): khoảng 60–100 mẫu câu, mỗi mẫu có cấu trúc câu, mức lịch sự, ai nói với ai, một câu ví dụ **đã viết lại**, tần suất (thấy mấy lần) và nhóm chủ đề.
- [ ] Đối chiếu Anki (`Japanese [Now]::*`, `日常会話単語`) để đánh dấu từ bạn đã có hoặc chưa có.
- [ ] Đề xuất 10 chủ đề bài (5 `jp-biz`, 5 `jp-daily`).

### Task 5: Viết đợt 1 (song song)

- [ ] Kỹ thuật: 20 mục planned đầu tiên theo thứ tự lộ trình, chia cho 5 agent × 4 bài. Mỗi agent biến mục planned thành bài thật: giữ id, bỏ `planned`, viết body và items. Mỗi agent đọc ghi chú Obsidian liên quan của bạn để tham khảo.
- [ ] Tiếng Nhật: 10 chủ đề từ Task 4, chia cho 2 agent × 5 bài, có id mới và `order` nối tiếp trong track jp.
- [ ] Không commit, không seed. Chạy validate và ghi báo cáo cho từng bài.

### Task 6: Duyệt → sửa → bạn đọc → seed

- [ ] Agent duyệt độc lập (kỹ thuật và JP tách riêng, có kiểm tra quyền riêng tư của mẫu câu JP) → một agent sửa theo kết quả duyệt → `content:validate` và `content:build`.
- [ ] Seed local. Gửi bạn link localhost cùng tóm tắt. **Dừng, chờ OK.**
- [ ] Sau OK: commit, `db:migrate:remote` (0002), `npm run deploy`, `seed:remote`, rồi kiểm tra trên production.
