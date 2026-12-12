# Chuỗi bài Database Index + Thư viện kiểu Obsidian: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thay bài `be-01` mỏng bằng chuỗi 4 bài Database Index viết kĩ. Thêm trang **Thư viện** để xem lại mọi bài: dạng danh sách có tìm kiếm, và dạng graph các bài nối nhau bằng `[[liên kết]]` giống Obsidian.

**Architecture:** Bài viết liên kết nhau bằng cú pháp `[[topic-id|chữ hiển thị]]`.
- Lúc build content, các liên kết được tách ra và kiểm tra. Kết quả lưu vào cột mới `topics.links_json`.
- Worker có 3 endpoint đọc mới: `/api/library`, `/api/library/search` và `/api/library/topics/:id` (bài để đọc tự do, kèm thẻ và backlinks).
- Web có trang `/library` (2 tab Danh sách | Graph) và trang đọc `/library/:id`. Graph vẽ bằng `d3-force`, tải lười (lazy chunk).
- 4 bài viết là content thuần (`content/be/…`), được viết song song với phần code.

**Tech Stack:** Worker Hono + D1/Drizzle, React 19 + react-router, `marked` (lesson.ts), thêm `d3-force` + `d3-zoom` (dependency mới, chỉ ở lazy chunk).

**Spec:** chính là phần "Mình hiểu ý bạn thế này" ngay dưới đây. Nó thay cho design doc riêng và **cần bạn xác nhận trước khi làm**.

---

## Mình hiểu ý bạn thế này (đọc phần này trước)

### A. Chuỗi 4 bài Database Index

**Vấn đề:** bài `be-01` hiện chỉ có 375 chữ và dùng các từ node, leaf, page mà không giải thích. Nó còn thiếu đúng phần bạn đã quên là clustered index.

**Mục tiêu:** đọc xong, bạn tự giải thích lại được cho người khác. Lấy cơ chế bên trong làm trọng tâm, có số liệu thật, hình minh hoạ và SQL thật.

| # | id (thư mục) | Tiêu đề (dự kiến) | Nội dung chính |
|---|---|---|---|
| 1 | `be-01-database-indexes` (**giữ id cũ**, viết lại thân bài) | Index & B-tree từ con số 0 | Page là gì. Full scan tốn bao nhiêu. Node, root, internal node, leaf. Đi từ root xuống leaf. Vì sao cây luôn cân bằng (tách node, cây chỉ cao thêm ở root). Fan-out và vì sao chỉ khoảng 3–4 tầng. B+tree: leaf nối nhau nên range scan nhanh. |
| 2 | `be-02-clustered-index` | Clustered và secondary index: dữ liệu thật nằm ở đâu | InnoDB: bảng chính là B+tree theo primary key, leaf chứa cả dòng. Secondary index trỏ về PK nên tốn thêm một lần tra. PostgreSQL: heap và TID, không có clustered index tự duy trì (lệnh `CLUSTER` chỉ sắp một lần). Vì sao PK là UUID ngẫu nhiên làm insert chậm (page split, cache). |
| 3 | `be-03-composite-covering-index` | Composite và covering index | Thứ tự cột và leftmost prefix. Equality trước, range sau. Selectivity. Covering index và index-only scan (`INCLUDE` trong Postgres, secondary index có sẵn PK trong InnoDB). |
| 4 | `be-04-index-cost-explain` | Cái giá của index và đọc EXPLAIN | Chi phí khi ghi: mỗi index phải cập nhật, page split, dung lượng. Khi nào **không** nên đánh index. Đọc `EXPLAIN` / `EXPLAIN ANALYZE` (Seq Scan, Index Scan, Index Only Scan, Bitmap Heap Scan). Vì sao planner bỏ qua index (selectivity, statistics, hàm bọc quanh cột). |

**Mỗi bài có:**
- khoảng 1.000–1.600 chữ, mở đầu bằng 1–2 câu hỏi để bạn tự nghĩ trước khi đọc;
- **thuật ngữ được định nghĩa ngay lần đầu xuất hiện**;
- hình mermaid, ví dụ SQL;
- liên kết `[[…]]` sang các bài khác trong chuỗi;
- 8–10 thẻ ôn và 3–5 câu test (có ít nhất 1 câu tự luận để nhờ Claude chấm).

**Ảnh hưởng tới tiến độ của bạn:**
- Bài 1 giữ id nên bạn vẫn được tính là đã học, đọc lại bản mới trong Thư viện. Thẻ mới của bài 1 sẽ được đưa vào ôn dần.
- Bài 2–4 lần lượt thành "Bài mới: Kỹ thuật" của 3 ngày tới.

**Quy định tạm nới:** độ dài tối đa của một bài trong `authoring-rules.md` nâng từ 1.200 lên **1.600 chữ**, vì bạn muốn bài viết kĩ hơn.

**Quy trình làm:** 4 bài do 4 agent viết song song. Sau đó mình duyệt chéo để không trùng lặp và kiểm tra mọi con số theo tài liệu gốc. Tiếp theo **bạn đọc bản nháp** và nói OK. Chỉ khi đó mới seed lên production.

### B. Thư viện ("kho tài liệu" kiểu Obsidian)

**Mục đích:** xem lại mọi bài bất cứ lúc nào, và thấy các bài liên quan với nhau ra sao.

1. **Tab mới "Thư viện"** trên thanh menu, đặt giữa "Test" và "Tiến độ". Trên điện thoại thanh tab dưới đáy sẽ có 6 mục.
2. **Dạng Danh sách:**
   - Nhóm theo Track, rồi Domain. Trong mỗi domain, bài xếp theo thứ tự học.
   - Mỗi bài hiện trạng thái: Đã học, Đang học hoặc Chưa học.
   - Có ô **tìm kiếm** theo tiêu đề và nội dung bài.
3. **Dạng Graph:**
   - Mỗi bài là một chấm, tô màu theo domain. Bài đã học sáng, bài chưa học mờ.
   - Đường nối giữa các chấm là các liên kết `[[…]]` giữa bài.
   - Mỗi bài còn nối với một **chấm domain** (giống tag trong Obsidian), để bài chưa có liên kết nào không bị lơ lửng.
   - Kéo, zoom, chạm vào chấm để mở bài.
4. **Trong trang bài học:**
   - `[[…]]` hiển thị thành link sang bài kia.
   - Cuối bài có mục **"Bài nhắc tới bài này"** (backlinks).
5. **Trên thẻ ôn:** khi đã lật mặt sau, có link "Xem bài gốc" để mở bài của thẻ đó.

**Thư viện mở hoàn toàn (user chốt):** mọi bài, kể cả bài chưa học, đều đọc được ngay trong Thư viện, không phải trả lời câu hỏi. Đọc trong Thư viện **không** tính là đã học và không đổi tiến độ. Luồng "Bài mới" ở trang Hôm nay vẫn hỏi trước như cũ.
- Trang đọc `/library/:id` hiện: thân bài, mục **"Thẻ của bài này"** (toàn bộ thẻ, mặt trước và mặt sau; cloze hiện đáp án tô sáng), và mục **"Bài nhắc tới bài này"**.
- Tìm kiếm hiện đoạn trích cho mọi bài.

**Không làm lần này (YAGNI):**
- sửa nội dung từ trong app;
- tag tự do;
- ghi chú cá nhân;
- graph dạng 3D.

**Đã chốt với user (2026-12-12):** (a) Thư viện mở hết, vào đọc luôn, không hỏi trước. (b) Tab mới "Thư viện", không gộp. (c) Có mục "Thẻ của bài này". (d) Chạy subagent-driven.

---

## Global Constraints

- Ngôn ngữ giao diện: tiếng Việt, câu viết hoa chữ đầu (sentence case), không dùng nhãn ALL CAPS. Thuật ngữ kỹ thuật giữ tiếng Anh.
- Cú pháp liên kết: `[[topic-id]]` hoặc `[[topic-id|chữ hiển thị]]`. `topic-id` khớp `^[a-z0-9][a-z0-9-]*$`. Liên kết nằm trong code span hoặc fenced code thì **không** tính.
- Liên kết tới id không tồn tại hoặc đã retired: `content:validate` báo **lỗi**. Lúc runtime, liên kết như vậy hiện thành chữ thường, không phải link.
- Search: `q` sau khi trim dài 1–100 ký tự, nếu không thì 400 `bad_query`. Escape `%` `_` `\` trong LIKE. Tối đa 30 kết quả. Có snippet cho mọi bài.
- Đọc trong Thư viện không ghi gì vào `topic_progress` (không start, không complete).
- Mọi `[[…]]` render thành link tới `/library/<id>` (trang đọc tự do), ở cả trang học lẫn trang Thư viện.
- Graph nằm trong lazy chunk dưới `src/web/lazy/`. Không file nào được precache import tĩnh `./lazy/` (postbuild check đã có).
- Mọi animation tôn trọng `prefers-reduced-motion`. Graph khi reduced-motion: chạy simulation đồng bộ đủ số tick rồi vẽ tĩnh.
- Dùng token màu và component hiện có (`slab`, `stone`, `btn-quiet`…). Giao diện đổi theo `data-tone`, không tự chế bảng màu mới.
- Bài viết theo `.claude/skills/clueless-content/` (SKILL.md + authoring-rules.md), trừ giới hạn độ dài đã nới lên 1.600 chữ.
- Không seed production trước khi user nói OK nội dung.

## Review Focus

1. Liên kết `[[x]]` trong code (`` `[[x]]` `` hoặc trong khối ```) phải giữ nguyên chữ, không thành link và không thành cạnh trong graph. Test ở Task 1 (compile) và Task 3 (render).
2. Search với `q` = `%`, `_`, `a\b`, chuỗi rỗng, hoặc 101 ký tự: lần lượt trả rỗng hoặc đúng kết quả (escape), 400, 400. Test ở Task 2.
3. Mở `/api/library/topics/:id` của bài chưa học: trả thân bài đầy đủ nhưng **không** tạo dòng `topic_progress`, và trang Hôm nay vẫn coi bài đó là "Bài mới" (vẫn hỏi trước). Test ở Task 2.
4. Topic bị retired: không xuất hiện trong `/api/library`, không thành backlink, và cạnh trỏ tới nó bị bỏ. Test ở Task 2.
5. Graph trên iPhone với khoảng 300 node: simulation dừng sau tối đa 300 tick, không chạy mãi. Graph không có cạnh nào hoặc chỉ có 1 node vẫn vẽ được. Test ở Task 5 (hàm layout thuần).

---

## File structure

- `src/core/wikilinks.ts` (mới): `extractWikilinks(md)` và `wikilinksToMarkdown(md, known)`. Đây là hàm thuần, dùng chung cho build content và web.
- `src/content/schema.ts`, `compile.ts`, `sql.ts`: tách liên kết, validate, ghi `links_json`.
- `migrations/0001_topic_links.sql`: thêm `topics.links_json TEXT NOT NULL DEFAULT '[]'`. `src/worker/db/schema.ts` thêm cột `linksJson`.
- `src/worker/services/library.ts` (mới): `getLibrary`, `searchLibrary`, `getBacklinks`.
- `src/worker/routes.ts`: thêm 2 route. `getTopic` trả thêm `backlinks`.
- `src/core/types.ts`: thêm type `LibraryResponse`, `LibraryTopic`, `SearchHit`, `TopicLink`.
- `src/web/lesson.ts`: render wikilink. `src/web/pages/Lesson.tsx`: mục backlinks. `src/web/pages/Review.tsx`: link "Xem bài gốc".
- `src/web/pages/Library.tsx` (mới): khung trang, tab, Danh sách, tìm kiếm. `src/web/lazy/LibraryGraph.tsx` (mới): graph. `src/core/graph-layout.ts` (mới, thuần): dựng node và cạnh, gọi simulation có giới hạn tick.
- `src/web/App.tsx`, `src/web/components/Layout.tsx` (+ `icons.tsx`): route `/library` và tab "Thư viện".
- `content/be/01-database-indexes/*`, `content/be/02-clustered-index/*`, `content/be/03-composite-covering-index/*`, `content/be/04-index-cost-explain/*`.
- `.claude/skills/clueless-content/authoring-rules.md`: nâng độ dài lên 1.600 và thêm quy tắc wikilink.

## Thứ tự và chạy song song

- Task 1, rồi Task 2, rồi Task 3: tuần tự (chung interface).
- Task 4 và Task 5 làm sau Task 2.
- Task 6–9 (content) song song với Task 1–5, vì chỉ đụng `content/`. Chỉ có bước validate liên kết là cần Task 1 xong trước.
- Task 10 (ghép, duyệt, xem thử, chờ user OK rồi seed) làm cuối.

---

### Task 1: Wikilinks trong content pipeline + cột `links_json`

**Files:** Create `src/core/wikilinks.ts`, `migrations/0001_topic_links.sql`. Modify `src/content/compile.ts`, `src/content/sql.ts`, `src/worker/db/schema.ts`, `.claude/skills/clueless-content/authoring-rules.md`. Test `test/core/wikilinks.test.ts`, `test/content/*` (theo file hiện có).

**Interfaces — Produces:**
- `extractWikilinks(md: string): string[]` trả về các topic id duy nhất, theo thứ tự xuất hiện. Bỏ qua code span và fenced code.
- `wikilinksToMarkdown(md: string, resolve: (id: string) => { title: string } | null): string` biến `[[id|text]]` thành `[text](/library/id)`, và `[[id]]` thành `[title](/library/id)`. Id không resolve được thì thành chữ thường (`text` hoặc `id`). Code giữ nguyên.
- Mỗi topic trong bundle có thêm `links: string[]`. Ghi xuống DB là `topics.links_json` (JSON array).

- [ ] **Step 1: Failing tests** `test/core/wikilinks.test.ts`:
  - `extractWikilinks("xem [[be-02-clustered-index|bài 2]] và [[be-03-x]] rồi [[be-02-clustered-index]]")` → `["be-02-clustered-index","be-03-x"]`;
  - `` extractWikilinks("`[[a]]` và ```\n[[b]]\n``` và [[c]]") `` → `["c"]`;
  - `extractWikilinks("[[Bad Id]] [[ok-1]]")` → `["ok-1"]`;
  - `wikilinksToMarkdown("[[a|x]] [[b]] [[zz]]", id => id==="a"?{title:"A"}:id==="b"?{title:"B"}:null)` → `"[x](/library/a) [B](/library/b) zz"`;
  - code span không bị đổi.
- [ ] **Step 2:** `npx vitest run test/core/wikilinks.test.ts` → FAIL (module chưa có).
- [ ] **Step 3:** Viết `src/core/wikilinks.ts`. Cách làm: tách fenced block và code span ra trước (giống `clozeInAttribute` trong `src/content/schema.ts`), rồi mới quét regex `\[\[([a-z0-9][a-z0-9-]*)(?:\|([^\]\n]+))?\]\]`.
- [ ] **Step 4:** Compile: gán `topic.links = extractWikilinks(lessonMd)`. Validate: mỗi link phải là một topic id có trong bundle, và không được tự trỏ vào chính nó. Sai thì ném lỗi dạng `"<topic-id>: link tới topic không tồn tại: <id>"`. Test trong test content hiện có: bundle có link sai thì validate fail với đúng thông điệp đó, bundle hợp lệ thì có `links`.
- [ ] **Step 5:** Migration `0001_topic_links.sql`: `ALTER TABLE topics ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';`. Thêm `linksJson: text("links_json").notNull().default("[]")` vào schema. `sql.ts` ghi `links_json` trong upsert topic. Test seed hiện có: round-trip đọc lại `links_json` đúng.
- [ ] **Step 6:** `authoring-rules.md`: sửa "Length: 400–1600 words" và thêm mục "Liên kết giữa bài: `[[topic-id|chữ]]`, chỉ trỏ tới topic có thật, tối đa khoảng 5 liên kết mỗi bài, đặt ở chỗ thật sự cần đọc thêm".
- [ ] **Step 7:** `npm run typecheck && npx vitest run && npm run content:validate` → pass. `npm run db:migrate:local` → `0001` ✅.
- [ ] **Step 8:** Commit `feat(content): [[wikilinks]] between lessons, stored as topics.links_json`.

### Task 2: API Thư viện, tìm kiếm, backlinks

**Files:** Create `src/worker/services/library.ts`, `test/worker/library.test.ts`. Modify `src/worker/routes.ts`, `src/worker/services/lessons.ts`, `src/core/types.ts`.

**Interfaces — Consumes:** cột `topics.links_json` (Task 1).
**Produces (`src/core/types.ts`):**
```ts
type TopicStatus = "new" | "started" | "done";
interface LibraryTopic { id: string; title: string; domainId: string; order: number; status: TopicStatus; links: string[] }
interface LibraryDomain { id: string; name: string; trackId: string; topics: LibraryTopic[] }
interface LibraryResponse { tracks: { id: string; name: string; domains: LibraryDomain[] }[] }
interface SearchHit { id: string; title: string; domainName: string; status: TopicStatus; snippet: string | null }
interface TopicLink { id: string; title: string }
```
- `GET /api/library` → `LibraryResponse`. Thứ tự giống `domains.yaml` (track, rồi domain, rồi `order_index`). Bỏ topic retired. `links` chỉ giữ id của topic còn sống.
- `GET /api/library/search?q=` → `{ hits: SearchHit[] }`. Tối đa 30 kết quả. Khớp tiêu đề trước, sau đó tới khớp nội dung (chỉ xét nội dung của bài `started`/`done`).
- `TopicDetail` (của `GET /api/topics/:id`) thêm `backlinks: TopicLink[]`: các topic còn sống có `links_json` chứa id này, xếp theo `order_index`.
- `GET /api/library/topics/:id` → `LibraryTopicDetail = { topic: { id; title; domainName; trackId; roadmapUrl: string|null; sources: string[] }; status: TopicStatus; lessonMd: string; cards: { id: string; kind: "qa"|"cloze"|"produce"; front: string; back: string; extra: string|null }[]; backlinks: TopicLink[] }`. Topic không có hoặc đã retired → 404 `not_found`. Không ghi gì vào DB. Cards: các card còn sống của topic, theo id.

- [ ] **Step 1: Failing tests** `test/worker/library.test.ts` (seed bundle nhỏ: 3 topic trong 2 domain, A link tới B, C retired và có link tới B):
  - library trả đúng thứ tự và trạng thái `new` → `started` (sau start) → `done` (sau complete);
  - không có C;
  - `links` của A là `["B"]`;
  - backlinks của B chỉ có A;
  - search `q=%` khi không topic nào chứa `%` → `hits: []`;
  - search `q` rỗng hoặc 101 ký tự → 400 `{error:"bad_query"}`;
  - bài khớp nội dung (kể cả chưa start) → snippet ≤ 160 ký tự có chứa `q`;
  - `/api/library/topics/A` khi A chưa start → 200, có `lessonMd` và `cards`; sau đó `SELECT count(*) FROM topic_progress` = 0 và `/api/today` vẫn đưa A làm bài mới;
  - `/api/library/topics/C` (retired) và id không tồn tại → 404;
  - không có Access → 401/403 như các route khác.
- [ ] **Step 2:** chạy test → FAIL.
- [ ] **Step 3:** Viết `library.ts`. Mỗi endpoint dùng 1 `db.batch`. Search dùng `LIKE ? ESCAPE '\'` trên `title` và `lesson_md`. Snippet cắt từ 60 ký tự trước chỗ khớp, tổng tối đa 160 ký tự, bỏ cú pháp markdown thô (`#`, `` ` ``, `[[`).
- [ ] **Step 4:** Test pass. `npm run typecheck`.
- [ ] **Step 5:** Commit `feat(api): library, search and backlinks`.

### Task 3: Render wikilink, backlinks trong bài, link "Xem bài gốc" trên thẻ

**Files:** Modify `src/web/lesson.ts`, `src/web/components/Markdown.tsx` (nếu cần truyền resolver), `src/web/pages/Lesson.tsx`, `src/web/pages/Review.tsx`; API review queue cần trả `topicId` cho mỗi thẻ (kiểm tra `getReviewQueue`; thêm vào nếu thiếu). Test `test/core/lesson.test.ts`, test worker review hiện có.

**Interfaces — Consumes:** `wikilinksToMarkdown` (Task 1), `TopicDetail.backlinks` và `LibraryResponse` (Task 2).
- `lessonToHtml(md, opts?: { resolveTopic?: (id: string) => { title: string } | null })`: chạy `wikilinksToMarkdown` trước `marked`. Lesson page lấy resolver từ `/api/library` (dùng cache của `useApiQuery`).

- [ ] **Step 1: Failing tests:**
  - `lessonToHtml("[[a|x]]", {resolveTopic: () => ({title:"A"})})` chứa `<a href="/library/a">x</a>`;
  - `` lessonToHtml("`[[a]]`") `` chứa `<code>[[a]]</code>`;
  - review queue item có `topicId`.
- [ ] **Step 2:** Viết code. Link nội bộ `/library/…` đi qua `navigate` của router (Markdown.tsx đã có xử lý click link nội bộ). Lesson page thêm mục cuối bài "Bài nhắc tới bài này" (danh sách link), chỉ hiện khi `backlinks.length > 0`. Review: sau khi lật thẻ, hiện link nhỏ "Xem bài gốc" tới `/library/<topicId>` (đọc tự do, không đụng tiến độ).
- [ ] **Step 3:** Test + typecheck pass. Commit `feat(web): wikilinks, backlinks, card → lesson link`.

### Task 4: Trang Thư viện (Danh sách + tìm kiếm + trang đọc + tab menu)

**Files:** Create `src/web/pages/Library.tsx`, `src/web/pages/LibraryTopic.tsx`. Modify `src/web/App.tsx` (route `library` và `library/:id`), `src/web/components/Layout.tsx` (NAV thêm `{ to: "/library", label: "Thư viện", Icon: LibraryIcon }` giữa Test và Tiến độ), `src/web/components/icons.tsx` (`LibraryIcon`: kệ sách, nét giống các icon khác).

**Interfaces — Consumes:** `GET /api/library`, `GET /api/library/search`, `GET /api/library/topics/:id` (Task 2), `lessonToHtml` có resolver (Task 3).

- [ ] **Step 1:** Trang `/library`:
  - Tiêu đề "Thư viện". Hai tab dùng `role="tablist"`: "Danh sách" và "Graph". Tab đang chọn lưu ở `?view=list|graph`.
  - Ô tìm kiếm có debounce 250 ms, nhãn "Tìm trong bài đã học". Có `q` thì hiện kết quả (tiêu đề, domain, snippet nếu có).
  - Không có `q` thì hiện danh sách nhóm Track → Domain. Mỗi bài là một hàng `stone` nhỏ gồm: số thứ tự, tiêu đề, chip trạng thái ("Đã học" màu done, "Đang học" màu accent, "Chưa học" màu muted), bấm vào mở `/library/:id`.
  - Domain chưa có bài nào hiện "Chưa có bài. Bảo Claude soạn đợt mới."
- [ ] **Step 1b:** Trang đọc `/library/:id` (`LibraryTopic.tsx`):
  - BackLink "Thư viện"; domain, tiêu đề, chip trạng thái;
  - thân bài render bằng `Markdown` (mermaid, wikilink → `/library/…`);
  - mục "Thẻ của bài này": mỗi thẻ là một `slab` nhỏ, mặt trước ở trên, mặt sau ở dưới (cloze: thay `{{c1::x}}` bằng `x` tô `mark`), `extra` chữ nhỏ màu muted;
  - mục "Bài nhắc tới bài này";
  - nếu bài chưa học: thêm một dòng nhỏ "Bài này chưa học. Học chính thức (trả lời trước) ở trang Hôm nay khi tới lượt." Không có nút start.
  - Không gọi API ghi nào.
- [ ] **Step 2:** Xem thử bằng chrome-live ở 1440 và 390, cả `?sky=clear:day` (tone sáng) lẫn `?sky=clear:night`. Thanh tab dưới đáy 6 mục không tràn ở 390px.
- [ ] **Step 3:** `npm run typecheck && npm run build` (check precache) pass. Commit `feat(web): library list and search`.

### Task 5: Dạng Graph (lazy chunk)

**Files:** Create `src/core/graph-layout.ts`, `src/web/lazy/LibraryGraph.tsx`, `test/core/graph-layout.test.ts`. Modify `package.json` (`d3-force`, `d3-zoom`, kèm `@types/*`), `src/web/pages/Library.tsx` (dùng `lazy(() => import("../lazy/LibraryGraph"))`).

**Interfaces — Produces:**
- `buildGraph(lib: LibraryResponse): { nodes: GraphNode[]; edges: GraphEdge[] }` với `GraphNode = { id: string; kind: "topic" | "domain"; label: string; domainId: string; status?: TopicStatus }` và `GraphEdge = { source: string; target: string; kind: "link" | "domain" }`. Cạnh `link` lấy từ `links` (bỏ trùng, coi A–B và B–A là một). Cạnh `domain` nối mỗi topic với node `domain:<id>`.
- `layoutGraph(g, { width, height, maxTicks = 300 }): Map<string, {x:number; y:number}>`: chạy `forceSimulation` đồng bộ tối đa `maxTicks` tick rồi dừng.

- [ ] **Step 1: Failing tests:**
  - 2 topic link qua lại nhau → đúng 1 cạnh `link`;
  - mỗi topic có 1 cạnh `domain`;
  - library rỗng → `nodes: [], edges: []` và layout trả Map rỗng;
  - 300 topic ngẫu nhiên → `layoutGraph` trả đủ 300+ vị trí đều hữu hạn (không NaN), chạy dưới 2 s trong test.
- [ ] **Step 2:** Viết code. `LibraryGraph.tsx` vẽ SVG (chạm vào node topic → `/library/<id>`):
  - node topic r=7; `done` tô màu domain, `started` có viền accent, `new` mờ 40%; node domain r=12 kèm nhãn;
  - cạnh `link` nét liền, cạnh `domain` nét đứt mảnh;
  - `d3-zoom` để kéo và zoom (chạm và chuột);
  - chạm hoặc click node topic → `navigate('/library/'+id)`; hover hoặc focus hiện tiêu đề; node có `tabIndex` và `aria-label`;
  - màu domain lấy từ dãy token hiện có (lily, accent, info, mastery-3…), xoay vòng theo thứ tự domain;
  - layout tính một lần lúc mount bằng `layoutGraph`, không animate liên tục, nên reduced-motion tự nhiên được tôn trọng.
- [ ] **Step 3:** Xem thử chrome-live 1440 và 390 (pinch zoom bằng emulate touch nếu được). `npm run build`: precache check vẫn ok và d3 chỉ có trong chunk lazy. Commit `feat(web): library graph view`.

### Task 6–9: Viết 4 bài (content, song song; mỗi bài một agent)

Mỗi agent đọc `.claude/skills/clueless-content/SKILL.md` + `authoring-rules.md` + `src/content/schema.ts`, rồi viết đúng một thư mục:

| Task | Thư mục | topic id | order | prefix thẻ/câu | Ghi chú riêng |
|---|---|---|---|---|---|
| 6 | `content/be/01-database-indexes/` | `be-01-database-indexes` (giữ) | 1 | `be-idx-` | Viết lại thân bài theo nội dung bài 1 ở bảng phần A. Giữ id `be-idx-c01..c04`, `be-idx-q01`, `be-idx-q02` nếu nghĩa không đổi (được sửa câu chữ, vd `c02` mặt sau thêm "mọi leaf cùng độ sâu + fan-out lớn ⇒ ~3–4 tầng"). **Chuyển** `be-idx-c05` (leftmost prefix) sang bài 3, giữ nguyên id. Thẻ mới bắt đầu từ `be-idx-c06`. |
| 7 | `content/be/02-clustered-index/` | `be-02-clustered-index` | 2 | `be-clu-` | Nguồn chính: MySQL InnoDB docs (clustered and secondary indexes), PostgreSQL docs (storage page layout, `CLUSTER`, index-only scans). |
| 8 | `content/be/03-composite-covering-index/` | `be-03-composite-covering-index` | 3 | `be-cmp-` | Nhận thẻ `be-idx-c05` (giữ nguyên id và nội dung, chỉ chuyển file). Nguồn: PostgreSQL multicolumn indexes, index-only scans + `INCLUDE`; use-the-index-luke. |
| 9 | `content/be/04-index-cost-explain/` | `be-04-index-cost-explain` | 4 | `be-cost-` | Nguồn: PostgreSQL `EXPLAIN` / using-explain, planner statistics; MySQL `EXPLAIN`. Output EXPLAIN minh hoạ phải ghi rõ là ví dụ. |

**Yêu cầu chung cho cả 4 bài:**
- Định nghĩa page, node, leaf… ngay lần đầu dùng. Bài 2–4 nhắc lại ngắn kèm `[[be-01-database-indexes|bài 1]]`.
- 1.000–1.600 chữ, 8–10 thẻ, 3–5 câu (≥1 câu `free` có rubric 3–4 ý), ≥1 hình mermaid, ≥1 ví dụ SQL.
- Mọi con số phải được kiểm tra theo tài liệu gốc, nếu không thì ghi "(tuỳ engine/phiên bản)".
- Không chép văn bản roadmap.sh ngoài mục cuối.
- Chỉ ghi vào thư mục của mình, **không commit, không seed**. Chạy `npm run content:validate` (link tới bài khác trong chuỗi có thể báo lỗi cho tới khi đủ 4 thư mục; ghi lại trong báo cáo).
- Báo cáo gồm: số chữ, số thẻ/câu, nguồn đã đọc, các chỗ chưa kiểm chứng được.

- [ ] Mỗi task: viết → validate → báo cáo (không commit).

### Task 10: Ghép, duyệt, xem thử, chờ user OK, rồi seed

- [ ] **Step 1:** Khi đủ 4 thư mục và Task 1 đã xong: `npm run content:validate && npm run content:build` → pass, link hợp lệ.
- [ ] **Step 2:** Một agent review **độc lập** (model mạnh nhất) đọc cả chuỗi theo checklist self-check của `authoring-rules.md`, cộng thêm: trùng lặp giữa các bài, thuật ngữ chưa định nghĩa, con số sai. Sửa theo kết quả review.
- [ ] **Step 3:** Seed local và xem thử 4 bài cùng Thư viện (list + graph) bằng chrome-live.
- [ ] **Step 4:** Gửi user: bản tóm tắt theo SKILL.md bước (5), kèm cách đọc bản nháp (chạy local hoặc đọc file markdown). **Dừng, chờ OK.**
- [ ] **Step 5:** Sau OK: commit content, `npm run db:migrate:remote` (cho `0001`), `npm run deploy`, `npm run seed:remote`. Kiểm tra trên production: Thư viện hiện 4 bài và graph có cạnh.

### Task 11: Graph tương tác hơn (kiểu Obsidian, gọn) — thêm sau khi user xem bản nháp

User: "sao nó k interactive như của obsidian … không cần full option customize như obsidian nhưng cũng phải interactive hơn tí". Tham chiếu: obsidian.md/help/Plugins/Graph+view (hover highlights connections, click opens, node size ∝ backlinks, text fade threshold, forces, local graph).

**Files:** Modify `src/web/lazy/LibraryGraph.tsx`, `src/core/graph-layout.ts` (+ tests), `src/web/pages/Library.tsx` (nếu cần cho thanh điều khiển); thêm `d3-drag` nếu cần.

- [ ] **Live physics:** mở tab → simulation chạy có animation (warm start từ layout tính sẵn hoặc từ tâm), lắng trong ~1–2 s rồi dừng (alpha < alphaMin). Kéo một node (chuột + touch) → node theo con trỏ (fx/fy), simulation chạy lại (alphaTarget ~0.3) nên các node nối với nó bị kéo theo; thả → bỏ fx/fy, graph lắng lại. Pan/zoom vẫn hoạt động khi kéo nền. Kéo không được tính là click (không mở bài).
- [ ] **Highlight:** hover (desktop) hoặc chọn (touch) một node → node đó + hàng xóm trực tiếp + cạnh giữa chúng giữ nguyên độ đậm, phần còn lại mờ ~15%; chuyển tiếp ~150 ms.
- [ ] **Cỡ node:** bán kính topic = base + k·sqrt(số backlinks + links) (giới hạn trên), hub domain giữ cỡ riêng.
- [ ] **Nhãn:** hiện đủ ở zoom fit mặc định; mờ dần khi zoom < ~0.7 (opacity theo zoom); node đang highlight luôn hiện nhãn đầy đủ (không cắt …).
- [ ] **Tương tác chạm:** touch tap node lần 1 → chọn + thẻ preview nổi ở đáy panel (tên đầy đủ, domain, chip trạng thái, nút "Đọc bài" → `/library/<id>`); tap nền → bỏ chọn. Desktop click → mở bài ngay; Enter/Space trên node đang focus → mở bài.
- [ ] **Thanh điều khiển nhỏ** (góc panel, nút `btn-quiet` cỡ nhỏ, có `aria-pressed`): "Căn giữa" (fit có animation), "Ẩn nhóm domain" (bỏ hub + cạnh domain, simulation chạy lại), "Chỉ xem quanh bài này" (chỉ bật khi có node được chọn: lọc còn node + hàng xóm depth 1).
- [ ] **Reduced motion:** không animation simulation (layout tĩnh như hiện tại), kéo node vẫn di chuyển node nhưng không mô phỏng; highlight không có transition.
- [ ] **Hiệu năng:** dừng simulation khi tab ẩn / khi lắng; ~300 node vẫn mượt (không re-render React mỗi tick: cập nhật thuộc tính SVG trực tiếp qua ref hoặc d3 selection).
- [ ] Tests (core, thuần): `neighbors(graph, id)` trả đúng hàng xóm; `nodeRadius(degree)` đơn điệu và có trần; `localSubgraph(graph, id)` đúng depth 1; filter bỏ hub giữ nguyên cạnh link.
- [ ] Xem thử chrome-live 1440 + 390 (touch), ngày + đêm: kéo node, hover, chọn trên mobile + preview, 3 nút. Screenshots vào `shots-task11/`. `npm run build` precache check pass.
