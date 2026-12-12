---
id: be-018-graphql
domain: be
title: "GraphQL: schema, resolver và cái giá của sự linh hoạt"
order: 18
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://graphql.org/learn/execution/
  - https://graphql.org/learn/performance/
  - https://graphql.org/learn/caching/
  - https://graphql.org/learn/subscriptions/
  - https://graphql.github.io/graphql-over-http/September2026/
  - https://github.com/graphql/dataloader
preQuestions:
  - "Query GraphQL lấy 50 bài viết, mỗi bài kèm `author { name }`. Nếu resolver `author` viết kiểu đơn giản nhất (naive, mỗi lần gọi một `SELECT`), server chạy bao nhiêu câu SQL: 1, 2 hay 51?"
  - "Một query GraphQL bị lỗi ở một field (ví dụ service tính giá bị timeout). HTTP status trả về thường là gì: 200, 400 hay 500?"
---
# GraphQL: schema, resolver và cái giá của sự linh hoạt

## Vấn đề: một màn hình, nhiều endpoint

Màn hình "chi tiết bài viết" của app mobile cần: tiêu đề bài, tên tác giả, 3 comment mới nhất. Với REST ([[be-016-rest|bài REST]]) thường phải gọi `GET /posts/7`, `GET /users/3`, `GET /posts/7/comments?limit=3`: ba vòng mạng (**under-fetching**), và mỗi response trả về cả chục field app không dùng (**over-fetching**). Web cần field khác mobile, nên backend lại thêm endpoint hay tham số.

**GraphQL** đảo vai: server công bố một **schema** mô tả *mọi* dữ liệu có thể hỏi, client gửi một **query** mô tả *đúng hình dạng* dữ liệu nó cần, thường qua **một endpoint** (`POST /graphql`). Response có cùng hình dạng với query.

## Schema: hợp đồng có kiểu

Schema viết bằng SDL (Schema Definition Language):

```graphql
type Post {
  id: ID!
  title: String!
  author: User!
  comments(last: Int): [Comment!]!
}

type User { id: ID!  name: String! }
type Comment { id: ID!  body: String! }

type Query {
  post(id: ID!): Post
}

type Mutation {
  addComment(postId: ID!, body: String!): Comment!
}

type Subscription {
  commentAdded(postId: ID!): Comment!
}
```

- `!` nghĩa là non-null; `[Comment!]!` là list không null, phần tử không null.
- Ba **root type** ứng với ba loại **operation**:
  - **query**: đọc dữ liệu;
  - **mutation**: thay đổi dữ liệu. Tài liệu GraphQL ghi các field ở gốc mutation được thực thi **tuần tự**, vì chúng có side effect;
  - **subscription**: nhận cập nhật real-time qua một request sống lâu. Spec không quy định transport; thực tế hay dùng WebSocket hoặc SSE. Mỗi subscription operation chỉ được có **đúng một** root field.

Client hỏi đúng màn hình trên bằng một query:

```graphql
query PostScreen($id: ID!) {
  post(id: $id) {
    title
    author { name }
    comments(last: 3) { body }
  }
}
```

## Cơ chế: resolver, mỗi field là một hàm

Server không "chạy query" như database. Nó đi theo cây của query, và **mỗi field của mỗi type được gắn một hàm resolver**. Resolver nhận 4 tham số: `obj` (object cha, kết quả của field phía trên), `args` (tham số của field), `context` (dùng chung cho cả request: user đang đăng nhập, kết nối DB), `info` (thông tin về query và schema).

```js
const resolvers = {
  Query: {
    post: (obj, args, ctx) => ctx.db.posts.findById(args.id),
  },
  Post: {
    author: (post, args, ctx) => ctx.db.users.findById(post.authorId),
    comments: (post, args, ctx) => ctx.db.comments.lastOf(post.id, args.last),
  },
  // Post.title không cần resolver: thư viện tự đọc property cùng tên (trivial resolver)
};
```

Thứ tự thực thi cho query trên:

```mermaid
flowchart TD
  Q["Query.post id 7"] --> P["Post object"]
  P --> T["Post.title - trivial"]
  P --> A["Post.author"]
  P --> C["Post.comments last 3"]
  A --> N["User.name - trivial"]
  C --> B["Comment.body x3 - trivial"]
```

Field trả về object thì tiếp tục đi xuống các field con; field trả về **scalar** (String, Int…) hay enum thì dừng. Mọi query luôn kết thúc ở scalar hoặc enum. Các field anh em như `author` và `comments` có thể chạy đồng thời.

## Hệ quả 1: N+1 nằm ngay trong resolver

Giờ query trang danh sách: `posts(first: 50) { title author { name } }`. Resolver `Query.posts` chạy 1 câu SQL lấy 50 bài. Rồi `Post.author` được gọi **50 lần**, mỗi lần một `SELECT ... FROM users WHERE id = ?`: tổng **51** câu. Đây chính là [[be-014-n1-problem|N+1 problem]], và GraphQL dễ gặp hơn REST vì mỗi resolver chỉ nhìn thấy *một* object cha, không biết 49 lời gọi anh em.

Cách sửa phổ biến là **batching** bằng **DataLoader**: resolver không query ngay mà gọi `loader.load(authorId)`. DataLoader gom mọi key được yêu cầu trong cùng một lượt thực thi (README gọi là "single frame of execution"), rồi gọi **một** hàm batch với cả danh sách key:

```js
const userLoader = new DataLoader(async (ids) => {
  const rows = await db.query("SELECT * FROM users WHERE id = ANY($1)", [ids]);
  return ids.map((id) => rows.find((u) => u.id === id)); // đúng thứ tự ids
});

// trong resolver:
author: (post) => userLoader.load(post.authorId)
```

51 câu thành 2 câu. Hàm batch phải trả về mảng **cùng độ dài và cùng thứ tự** với mảng key. DataLoader còn cache theo key, nên tạo loader **mới cho mỗi request** (đặt trong `context`) để user này không thấy dữ liệu cache của user khác.

## Hệ quả 2: cache HTTP khó hơn

Với REST, **URL là khoá cache**: `GET /posts/7` cache ở trình duyệt, CDN, reverse proxy. GraphQL thường dồn mọi thứ vào `POST /graphql` với query nằm trong body; POST mặc định không được cache, và một URL chứa vô số dạng query khác nhau.

Các cách bù:

- **GET cho query**: spec GraphQL over HTTP cho phép GET với query trong query string, và cấm dùng GET cho mutation (server phải trả 4xx, khuyến nghị 405 Method Not Allowed). Query dài có thể vượt giới hạn URL, nên dùng **persisted queries**: client gửi *hash* của query, server tra hash ra query đã lưu.
- **Cache ở client theo object**: mỗi object có một `id` duy nhất toàn cục (hay `__typename` + `id`), client (Apollo, Relay…) chuẩn hoá response thành bảng `id → object`.

## Hệ quả 3: lỗi và chi phí query

- Lỗi khi thực thi một field (ví dụ service con timeout) không làm hỏng cả response: field đó thành `null`, lỗi nằm trong mảng `errors`. Spec GraphQL over HTTP (bản September 2026) coi đây là *partial success*: **không** dùng 4xx/5xx; chỉ có `data` thì 200, có cả `data` lẫn `errors` thì khuyến nghị mã **294** (client không biết mã này phải coi như 200). Nhiều server hiện vẫn trả **200** cho cả hai trường hợp (tuỳ thư viện/phiên bản). Hệ quả: monitoring chỉ nhìn 5xx sẽ bỏ sót lỗi; phải đọc `errors` hoặc đếm 294.
- Lỗi *trước* khi thực thi (query sai cú pháp, không qua validation, biến sai kiểu) thì không có `data`; spec yêu cầu 4xx/5xx, ví dụ 400 khi không parse được, 422 khi không qua validation.
- Client tự chọn hình dạng query, nên có thể gửi query lồng rất sâu (`friends { friends { friends ... } } }`) làm quá tải DB. Cần **demand control**: phân trang mọi list, giới hạn độ sâu/độ rộng, phân tích độ phức tạp query, rate limit.

## Khi nào dùng, khi nào không

- **Hợp**: nhiều client (web, mobile, đối tác) cần dữ liệu khác nhau từ cùng một đồ thị dữ liệu; một lớp gom nhiều backend; UI thay đổi nhanh.
- **Kém hợp**: API đơn giản kiểu CRUD với một client; nơi cache HTTP/CDN là trọng tâm; upload file lớn; team chưa sẵn sàng lo DataLoader, giới hạn độ sâu và monitoring lỗi trong body.

## Ví dụ chạy được

```bash
curl -s -X POST https://example.com/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"query PostScreen($id: ID!) { post(id: $id) { title author { name } } }","variables":{"id":"7"}}'
```

Response minh hoạ (một field lỗi; nhiều server trả 200, spec 2026 khuyến nghị 294):

```json
{
  "data": { "post": { "title": "Hello", "author": null } },
  "errors": [{ "message": "user service timeout", "path": ["post", "author"] }]
}
```

(Trong schema trên `author` là `User!`, nên trên thực tế `null` sẽ lan lên làm cả `post` thành `null`; ví dụ minh hoạ giả định `author` nullable.)

## Tóm tắt để giải thích lại

- Schema có kiểu + một endpoint; client chọn đúng field cần.
- Mỗi field là một resolver `(obj, args, context, info)`; thực thi đi theo cây query tới scalar.
- Resolver chỉ thấy một object cha ⇒ N+1; sửa bằng DataLoader (batch + cache theo request).
- Cache HTTP theo URL khó ⇒ GET + persisted queries, cache client theo `id`.
- Lỗi field trả 2xx (200, hoặc 294 theo spec 2026), lỗi nằm trong `errors`; cần giới hạn độ sâu/độ phức tạp.

## Roadmap.sh

> GraphQL is Facebook's query language for APIs, allowing clients to request exactly the data they need. Uses a single endpoint with schema-defined data structure, reducing over-fetching and under-fetching. More flexible than REST for complex applications with diverse platform needs. Most servers expose it over HTTP, and the GraphQL over HTTP specification now standardizes the methods, media types and status codes for doing so.

— roadmap.sh, Backend Developer Roadmap. Links: [graphql.org](https://graphql.org/), [How to GraphQL](https://www.howtographql.com/basics/3-big-picture/)
