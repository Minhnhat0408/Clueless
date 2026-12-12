---
id: be-019-open-api-specs
domain: be
title: "OpenAPI: hợp đồng máy đọc được cho HTTP API"
order: 19
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://spec.openapis.org/oas/v3.1.0.html
  - https://spec.openapis.org/oas/v3.2.0.html
  - https://learn.openapis.org/best-practices.html
  - https://openapi-generator.tech/docs/usage/
  - https://docs.pact.io/
  - https://docs.pact.io/getting_started/how_pact_works
preQuestions:
  - "Backend đổi field `user_name` thành `username` trong response và quên báo team mobile. Lỗi sẽ bị phát hiện ở đâu nếu không có gì khác: lúc compile, lúc chạy CI, hay khi người dùng mở app?"
  - "Team có file OpenAPI 2.000 dòng nhưng code thật đã sửa 3 lần kể từ lúc viết file. File đó còn giá trị gì: vẫn là tài liệu đáng tin, hay có thể đang nói dối?"
---
# OpenAPI: hợp đồng máy đọc được cho HTTP API

## Vấn đề: hợp đồng chỉ nằm trong đầu người

Một HTTP API ([[be-016-rest|REST]]) là một lời hứa: `GET /users/42` trả về JSON có `id` kiểu số, `name` kiểu chuỗi, 404 nếu không có. Nếu lời hứa đó chỉ nằm trong code server, trên Confluence hay trong tin nhắn, thì: team mobile phải đọc code hoặc hỏi; ai đổi tên field thì bên kia chỉ biết khi app vỡ ở máy người dùng; và mỗi client phải tự viết tay code gọi API.

**OpenAPI Specification** (OAS, trước đây gọi là Swagger) chuẩn hoá lời hứa đó thành một **tài liệu máy đọc được**, viết bằng YAML hoặc JSON. Spec tự mô tả là "một interface chuẩn, không phụ thuộc ngôn ngữ, cho HTTP API". Vì máy đọc được, cùng một file sinh ra được tài liệu, code client, code server stub, mock server và test.

Các phiên bản đang gặp: 3.0.x, 3.1.x và 3.2.0 (công bố tháng 9/2025). Bài này dùng 3.1 làm ví dụ; cấu trúc chung giống nhau.

## Cấu trúc một tài liệu OpenAPI

```yaml
openapi: 3.1.0
info:
  title: User API
  version: 1.4.0          # phiên bản của tài liệu này, không phải của OAS
paths:
  /users/{id}:
    get:
      operationId: getUser
      parameters:
        - name: id
          in: path
          required: true
          schema: { type: integer, minimum: 1 }
      responses:
        "200":
          description: Tìm thấy user
          content:
            application/json:
              schema: { $ref: "#/components/schemas/User" }
        "404":
          $ref: "#/components/responses/NotFound"
components:
  schemas:
    User:
      type: object
      required: [id, name]
      properties:
        id:   { type: integer }
        name: { type: string, maxLength: 100 }
        email: { type: string, format: email }
  responses:
    NotFound:
      description: Không tìm thấy
```

Đọc từ trên xuống:

- **`openapi`** (bắt buộc): phiên bản của *spec OpenAPI* mà file tuân theo. Công cụ dựa vào đây để biết cách đọc.
- **`info`** (bắt buộc): metadata, bắt buộc có `title` và `version`. `version` ở đây là phiên bản của *chính tài liệu này*, khác với phiên bản OAS ở dòng `openapi`.
- Tài liệu 3.1 phải có ít nhất một trong `paths`, `components`, `webhooks`.
- **`paths`**: các đường dẫn tương đối tới endpoint. `{id}` là **path templating**: phần URL thay được, phải khai báo tương ứng trong `parameters` với `in: path`. Dưới mỗi path là các **operation** theo HTTP method (`get`, `post`…), mỗi operation có `parameters`, `requestBody`, `responses` theo status code.
- **`components`**: kho đồ dùng lại: `schemas`, `responses`, `parameters`, `requestBodies`, `headers`, `securitySchemes`, `examples`, `links`, `callbacks`, `pathItems`.
- **`$ref`**: con trỏ tới một chỗ khác, ví dụ `#/components/schemas/User` nghĩa là "trong file này, đi vào `components` → `schemas` → `User`". Một định nghĩa, dùng ở nhiều nơi: sửa `User` một lần là mọi endpoint trả `User` đều đổi theo. Hướng dẫn của OpenAPI Initiative khuyên: thấy một đoạn YAML lặp lại thì chuyển vào `components` và `$ref` tới nó.
- **Schema Object**: mô tả hình dạng dữ liệu. Ở 3.1 nó là siêu tập của **JSON Schema** (chuẩn mô tả và validate cấu trúc JSON) **Draft 2020-12**, nên các ràng buộc như `required`, `minimum`, `maxLength`, `enum`, `format` dùng được trực tiếp để validate.

```mermaid
flowchart LR
  Doc["openapi.yaml"] --> P["paths /users/{id}"]
  Doc --> C["components"]
  P --> Op["get: parameters, responses"]
  Op -->|"$ref"| S["schemas/User"]
  Op -->|"$ref"| R["responses/NotFound"]
  C --> S
  C --> R
```

## Design-first và code-first

Có hai cách để tài liệu ra đời:

- **Code-first**: viết code trước, dùng annotation hay thư viện để *sinh* tài liệu OpenAPI từ code (nhiều framework làm sẵn). Ưu: nhanh, tài liệu khớp với code. Nhược: thiết kế API bị quyết định bởi tiện lợi của framework; client chỉ thấy hợp đồng *sau khi* server đã viết xong.
- **Design-first**: viết (và review) file OpenAPI trước, như viết interface; frontend, mobile, backend đồng ý trên file đó rồi mới code. Ưu: các team làm song song (frontend dùng mock server sinh từ spec), thay đổi hợp đồng thành một diff có thể review. Nhược: phải có cơ chế giữ code khớp với file.

Hướng dẫn chính thức của OpenAPI Initiative nghiêng hẳn về **design-first**, với lý do: số API viết được bằng code nhiều hơn hẳn số API mô tả được bằng OpenAPI, nên code-first dễ sinh ra thứ spec không mô tả nổi. Dù chọn cách nào, nguyên tắc chung là **một nguồn sự thật duy nhất**: hoặc file sinh ra code, hoặc code sinh ra file, đừng để hai thứ được sửa tay độc lập. Đó chính là câu trả lời cho câu hỏi đầu bài: file 2.000 dòng sửa tay song song với code sẽ dần **nói dối**.

## Codegen: từ hợp đồng ra code

Vì file mô tả đủ kiểu dữ liệu và operation, công cụ như **OpenAPI Generator** sinh được client SDK, model và server stub cho nhiều ngôn ngữ. Lệnh cơ bản cần `-i` (file đầu vào), `-g` (generator), `-o` (thư mục ra):

```bash
openapi-generator-cli generate -i openapi.yaml -g typescript-fetch -o ./client
```

Kết quả (minh hoạ) là hàm kiểu `getUser({ id: 42 }): Promise<User>` với interface `User { id: number; name: string; email?: string }`. Khi backend đổi `name` thành `fullName` trong spec và sinh lại client, code frontend còn dùng `user.name` sẽ **lỗi lúc compile**, chứ không phải lúc người dùng mở app.

## Contract testing: kiểm tra lời hứa được giữ

Có spec chưa đủ; cần kiểm tra code thật khớp với nó. **Contract testing**, theo tài liệu Pact, là kiểm tra một điểm tích hợp bằng cách kiểm tra **từng bên một cách độc lập** xem message của nó có khớp hợp đồng không, thay cho integration test đắt và dễ vỡ phải dựng cả hệ thống.

Hai hướng phổ biến:

- **Kiểm tra theo spec (provider)**: trong CI, gọi server thật và validate từng response với schema trong OpenAPI (đúng status, đủ field `required`, đúng kiểu). Response thiếu `name` ⇒ test đỏ trước khi merge.
- **Consumer-driven (Pact)**: phía client viết test với mock provider, khai báo request nó gửi và response tối thiểu nó cần. Pact sinh ra **pact file** mô tả các tương tác đó. Phía provider chạy *verification*: gửi lại từng request vào server thật và so response với kỳ vọng tối thiểu. Ưu điểm: chỉ phần client thực sự dùng bị khoá, provider vẫn tự do đổi phần không ai dùng.

```mermaid
sequenceDiagram
  participant FE as Consumer test
  participant M as Pact mock
  participant PF as Pact file
  participant BE as Provider thật
  FE->>M: GET /users/42
  M-->>FE: 200 với id, name
  M->>PF: ghi lại tương tác
  PF->>BE: verification gửi lại GET /users/42
  BE-->>PF: response thật, so với kỳ vọng
```

## Khi nào đáng làm

- **Đáng**: API dùng bởi nhiều team hoặc bên ngoài; frontend và backend làm song song; cần SDK nhiều ngôn ngữ; muốn tài liệu tương tác (Swagger UI đọc file và hiện nút "Try it out").
- **Ít đáng**: script nội bộ một người dùng; API không theo kiểu HTTP request/response (gRPC dùng `.proto`, GraphQL có schema riêng).
- Cái giá: phải giữ nguồn sự thật duy nhất và đưa validate/contract test vào CI; spec không được kiểm tra thì sớm muộn sẽ lệch.

## Tóm tắt để giải thích lại

- OpenAPI = hợp đồng HTTP API dạng YAML/JSON máy đọc được.
- Bắt buộc `openapi`, `info`; nội dung chính ở `paths` (endpoint + operation) và `components` (schema dùng lại qua `$ref`).
- Design-first: thống nhất file trước rồi code; luôn giữ một nguồn sự thật.
- Codegen biến thay đổi hợp đồng thành lỗi compile; contract test biến nó thành test đỏ trong CI.

## Roadmap.sh

> OpenAPI Specification (OAS), formerly Swagger, is a standard for defining and documenting RESTful APIs in YAML/JSON format. Describes endpoints, formats, authentication, and metadata. Enables client generation, automated documentation, testing, and promotes API design consistency.

— roadmap.sh, Backend Developer Roadmap. Links: [swagger.io/specification](https://swagger.io/specification/), [Swagger Editor](https://swagger.io/tools/swagger-editor/)
