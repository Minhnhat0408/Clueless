---
id: be-019-open-api-specs
domain: be
title: "OpenAPI: a machine-readable contract for HTTP APIs"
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
  - "The backend renames the response field `user_name` to `username` and forgets to tell the mobile team. With nothing else in place, where will the bug be caught: at compile time, in CI, or when users open the app?"
  - "The team has a 2,000-line OpenAPI file, but the real code has changed 3 times since it was written. What is that file worth now: still trustworthy documentation, or possibly lying?"
---
# OpenAPI: a machine-readable contract for HTTP APIs

## The problem: a contract that lives only in people's heads

An HTTP API ([[be-016-rest|REST]]) is a promise: `GET /users/42` returns JSON with a numeric `id`, a string `name`, and 404 if the user doesn't exist. If that promise lives only in the server code, on Confluence or in chat messages, then: the mobile team has to read the code or ask; when someone renames a field, the other side only finds out when the app breaks on a user's phone; and every client has to hand-write its API-calling code.

The **OpenAPI Specification** (OAS, formerly called Swagger) standardizes that promise into a **machine-readable document**, written in YAML or JSON. The spec describes itself as "a standard, programming language-agnostic interface description for HTTP APIs". Because machines can read it, one file can generate documentation, client code, server stubs, mock servers and tests.

Versions you'll run into: 3.0.x, 3.1.x and 3.2.0 (published September 2025). This lesson uses 3.1 for examples; the overall structure is the same.

## Structure of an OpenAPI document

```yaml
openapi: 3.1.0
info:
  title: User API
  version: 1.4.0          # version of this document, not of OAS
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
          description: User found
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
      description: Not found
```

Reading top to bottom:

- **`openapi`** (required): the version of the *OpenAPI spec* this file follows. Tools use it to know how to read the file.
- **`info`** (required): metadata; `title` and `version` are required. This `version` is the version of *this document itself*, distinct from the OAS version on the `openapi` line.
- A 3.1 document must contain at least one of `paths`, `components`, `webhooks`.
- **`paths`**: relative paths to the endpoints. `{id}` is **path templating**: a replaceable part of the URL, which must be declared correspondingly in `parameters` with `in: path`. Under each path are **operations** keyed by HTTP method (`get`, `post`…); each operation has `parameters`, `requestBody`, and `responses` keyed by status code.
- **`components`**: the store of reusable pieces: `schemas`, `responses`, `parameters`, `requestBodies`, `headers`, `securitySchemes`, `examples`, `links`, `callbacks`, `pathItems`.
- **`$ref`**: a pointer to somewhere else; e.g. `#/components/schemas/User` means "in this file, go into `components` → `schemas` → `User`". One definition, used in many places: change `User` once and every endpoint returning `User` changes with it. The OpenAPI Initiative's guidance says: when you see a block of YAML repeated, move it into `components` and `$ref` it.
- **Schema Object**: describes the shape of data. In 3.1 it is a superset of **JSON Schema** (the standard for describing and validating JSON structure) **Draft 2020-12**, so constraints like `required`, `minimum`, `maxLength`, `enum`, `format` can be used directly for validation.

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

## Design-first vs code-first

There are two ways for the document to come into being:

- **Code-first**: write the code first, and use annotations or a library to *generate* the OpenAPI document from the code (many frameworks do this out of the box). Pro: fast, and the document matches the code. Con: the API design gets shaped by whatever is convenient for the framework; clients only see the contract *after* the server is written.
- **Design-first**: write (and review) the OpenAPI file first, like writing an interface; frontend, mobile and backend agree on that file before coding. Pro: teams work in parallel (the frontend uses a mock server generated from the spec), and a contract change becomes a reviewable diff. Con: you need a mechanism to keep the code in line with the file.

The OpenAPI Initiative's official guidance leans firmly towards **design-first**, reasoning that far more APIs can be written in code than can be described by OpenAPI, so code-first easily produces something the spec can't describe. Whichever you choose, the common principle is **a single source of truth**: either the file generates the code, or the code generates the file; never let the two be hand-edited independently. That answers the opening question: a 2,000-line file hand-edited alongside the code will gradually **lie**.

## Codegen: from contract to code

Because the file fully describes the data types and operations, tools such as **OpenAPI Generator** can generate client SDKs, models and server stubs for many languages. The basic command needs `-i` (input file), `-g` (generator) and `-o` (output directory):

```bash
openapi-generator-cli generate -i openapi.yaml -g typescript-fetch -o ./client
```

The result (illustrative) is a function like `getUser({ id: 42 }): Promise<User>` with an interface `User { id: number; name: string; email?: string }`. When the backend renames `name` to `fullName` in the spec and the client is regenerated, frontend code still using `user.name` **fails at compile time**, not when users open the app.

## Contract testing: checking that the promise is kept

Having a spec isn't enough; you need to check that the real code matches it. **Contract testing**, as the Pact docs put it, tests an integration point by checking **each side independently** to see whether the messages it sends or receives conform to the contract, instead of expensive, brittle integration tests that spin up the whole system.

Two common approaches:

- **Spec-based checking (provider)**: in CI, call the real server and validate each response against the schema in the OpenAPI file (right status, all `required` fields present, right types). A response missing `name` ⇒ the test goes red before merge.
- **Consumer-driven (Pact)**: the client side writes tests against a mock provider, declaring the requests it sends and the minimal response it needs. Pact generates a **pact file** describing those interactions. The provider side runs *verification*: it replays each request against the real server and compares the response with the minimal expectation. Advantage: only what the client actually uses is locked in; the provider stays free to change parts nobody uses.

```mermaid
sequenceDiagram
  participant FE as Consumer test
  participant M as Pact mock
  participant PF as Pact file
  participant BE as Real provider
  FE->>M: GET /users/42
  M-->>FE: 200 with id, name
  M->>PF: record the interaction
  PF->>BE: verification replays GET /users/42
  BE-->>PF: real response, compared with expectation
```

## When it's worth it

- **Worth it**: APIs used by several teams or external parties; frontend and backend working in parallel; SDKs needed in several languages; interactive docs wanted (Swagger UI reads the file and shows a "Try it out" button).
- **Less worth it**: an internal script used by one person; APIs that aren't HTTP request/response style (gRPC uses `.proto`, GraphQL has its own schema).
- The cost: you must keep a single source of truth and put validation/contract tests into CI; a spec that nothing checks will drift sooner or later.

## Summary to explain it back

- OpenAPI = an HTTP API contract in machine-readable YAML/JSON.
- `openapi` and `info` are required; the main content is in `paths` (endpoints + operations) and `components` (schemas reused via `$ref`).
- Design-first: agree on the file first, then code; always keep one source of truth.
- Codegen turns contract changes into compile errors; contract tests turn them into red tests in CI.

## Roadmap.sh

> OpenAPI Specification (OAS), formerly Swagger, is a standard for defining and documenting RESTful APIs in YAML/JSON format. Describes endpoints, formats, authentication, and metadata. Enables client generation, automated documentation, testing, and promotes API design consistency.

— roadmap.sh, Backend Developer Roadmap. Links: [swagger.io/specification](https://swagger.io/specification/), [Swagger Editor](https://swagger.io/tools/swagger-editor/)
