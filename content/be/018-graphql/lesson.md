---
id: be-018-graphql
domain: be
title: "GraphQL: schema, resolvers and the price of flexibility"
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
  - "A GraphQL query fetches 50 posts, each with `author { name }`. If the `author` resolver is written the simplest (naive) way, one `SELECT` per call, how many SQL statements does the server run: 1, 2 or 51?"
  - "A GraphQL query fails on one field (say the pricing service times out). What HTTP status is usually returned: 200, 400 or 500?"
---
# GraphQL: schema, resolvers and the price of flexibility

## The problem: one screen, many endpoints

The "post detail" screen of a mobile app needs: the post title, the author's name, and the 3 latest comments. With REST ([[be-016-rest|the REST lesson]]) you'd typically call `GET /posts/7`, `GET /users/3`, `GET /posts/7/comments?limit=3`: three network round trips (**under-fetching**), and each response carries a dozen fields the app doesn't use (**over-fetching**). The web app needs different fields than mobile, so the backend adds yet more endpoints or parameters.

**GraphQL** flips the roles: the server publishes a **schema** describing *all* the data that can be asked for, and the client sends a **query** describing *exactly the shape* of the data it needs, usually to **a single endpoint** (`POST /graphql`). The response has the same shape as the query.

## Schema: a typed contract

The schema is written in SDL (Schema Definition Language):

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

- `!` means non-null; `[Comment!]!` is a non-null list of non-null elements.
- Three **root types** correspond to three kinds of **operation**:
  - **query**: read data;
  - **mutation**: change data. The GraphQL docs state that root fields of a mutation are executed **serially**, because they have side effects;
  - **subscription**: receive real-time updates over a long-lived request. The spec doesn't mandate a transport; in practice WebSocket or SSE is common. Each subscription operation may have **exactly one** root field.

The client asks for exactly that screen with one query:

```graphql
query PostScreen($id: ID!) {
  post(id: $id) {
    title
    author { name }
    comments(last: 3) { body }
  }
}
```

## The mechanism: resolvers, one function per field

The server doesn't "run the query" the way a database does. It walks the tree of the query, and **every field of every type has a resolver function attached**. A resolver receives 4 arguments: `obj` (the parent object, i.e. the result of the field above), `args` (the field's arguments), `context` (shared by the whole request: the logged-in user, the DB connection), and `info` (information about the query and schema).

```js
const resolvers = {
  Query: {
    post: (obj, args, ctx) => ctx.db.posts.findById(args.id),
  },
  Post: {
    author: (post, args, ctx) => ctx.db.users.findById(post.authorId),
    comments: (post, args, ctx) => ctx.db.comments.lastOf(post.id, args.last),
  },
  // Post.title needs no resolver: the library reads the property of the same name (trivial resolver)
};
```

Execution order for the query above:

```mermaid
flowchart TD
  Q["Query.post id 7"] --> P["Post object"]
  P --> T["Post.title - trivial"]
  P --> A["Post.author"]
  P --> C["Post.comments last 3"]
  A --> N["User.name - trivial"]
  C --> B["Comment.body x3 - trivial"]
```

A field that returns an object continues down into its child fields; a field that returns a **scalar** (String, Int…) or an enum stops. Every query always ends at scalars or enums. Sibling fields such as `author` and `comments` can run concurrently.

## Consequence 1: N+1 lives right inside the resolvers

Now take a list page query: `posts(first: 50) { title author { name } }`. The `Query.posts` resolver runs 1 SQL statement to fetch 50 posts. Then `Post.author` is called **50 times**, each running `SELECT ... FROM users WHERE id = ?`: **51** statements in total. This is exactly the [[be-014-n1-problem|N+1 problem]], and GraphQL hits it more easily than REST because each resolver only sees *one* parent object and knows nothing about its 49 sibling calls.

The common fix is **batching** with **DataLoader**: instead of querying right away, the resolver calls `loader.load(authorId)`. DataLoader collects every key requested within the same tick of execution (the README calls it a "single frame of execution"), then calls **one** batch function with the whole list of keys:

```js
const userLoader = new DataLoader(async (ids) => {
  const rows = await db.query("SELECT * FROM users WHERE id = ANY($1)", [ids]);
  return ids.map((id) => rows.find((u) => u.id === id)); // same order as ids
});

// in the resolver:
author: (post) => userLoader.load(post.authorId)
```

51 statements become 2. The batch function must return an array of **the same length and the same order** as the key array. DataLoader also caches by key, so create a **new loader per request** (put it in `context`) so one user never sees another user's cached data.

## Consequence 2: HTTP caching gets harder

With REST, **the URL is the cache key**: `GET /posts/7` can be cached by the browser, a CDN, a reverse proxy. GraphQL usually funnels everything into `POST /graphql` with the query in the body; POST is not cached by default, and one URL covers countless different query shapes.

Ways to compensate:

- **GET for queries**: the GraphQL over HTTP spec allows GET with the query in the query string, and forbids GET for mutations (the server must respond with 4xx; 405 Method Not Allowed is recommended). Long queries can exceed URL limits, so use **persisted queries**: the client sends a *hash* of the query and the server looks up the stored query by that hash.
- **Client-side caching by object**: each object has a globally unique `id` (or `__typename` + `id`), and the client (Apollo, Relay…) normalizes responses into an `id → object` table.

## Consequence 3: errors and query cost

- An error while executing one field (e.g. a downstream service times out) doesn't break the whole response: that field becomes `null` and the error goes into the `errors` array. The GraphQL over HTTP spec (September 2026 edition) treats this as *partial success*: **don't** use 4xx/5xx; with only `data` it's 200, and with both `data` and `errors` the recommended code is **294** (a client that doesn't know this code must treat it as 200). Many servers still return **200** in both cases (depends on library/version). Consequence: monitoring that only watches 5xx will miss errors; you must read `errors` or count 294s.
- An error *before* execution (syntax error, failed validation, wrongly typed variable) produces no `data`; the spec requires 4xx/5xx, e.g. 400 when the request can't be parsed and 422 when it fails validation.
- The client chooses the query shape, so it can send very deeply nested queries (`friends { friends { friends { ... } } }`) that overload the DB. You need **demand control**: paginate every list, limit depth/breadth, analyze query complexity, rate limit.

## When to use it, when not

- **Good fit**: many clients (web, mobile, partners) needing different data from the same data graph; a layer that aggregates many backends; a fast-changing UI.
- **Poor fit**: a simple CRUD API with one client; places where HTTP/CDN caching is central; large file uploads; a team not ready to handle DataLoader, depth limits and monitoring of errors inside the body.

## Runnable example

```bash
curl -s -X POST https://example.com/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"query PostScreen($id: ID!) { post(id: $id) { title author { name } } }","variables":{"id":"7"}}'
```

Illustrative response (one field failed; many servers return 200, the 2026 spec recommends 294):

```json
{
  "data": { "post": { "title": "Hello", "author": null } },
  "errors": [{ "message": "user service timeout", "path": ["post", "author"] }]
}
```

(In the schema above `author` is `User!`, so in reality the `null` would propagate up and turn the whole `post` into `null`; the example assumes `author` is nullable.)

## Summary to explain it back

- A typed schema + a single endpoint; the client picks exactly the fields it needs.
- Each field is a resolver `(obj, args, context, info)`; execution walks the query tree down to scalars.
- A resolver sees only one parent object ⇒ N+1; fix it with DataLoader (batching + per-request cache).
- URL-based HTTP caching is hard ⇒ GET + persisted queries, client-side cache by `id`.
- Field errors return 2xx (200, or 294 per the 2026 spec) with errors in `errors`; you need depth/complexity limits.

## Roadmap.sh

> GraphQL is Facebook's query language for APIs, allowing clients to request exactly the data they need. Uses a single endpoint with schema-defined data structure, reducing over-fetching and under-fetching. More flexible than REST for complex applications with diverse platform needs. Most servers expose it over HTTP, and the GraphQL over HTTP specification now standardizes the methods, media types and status codes for doing so.

— roadmap.sh, Backend Developer Roadmap. Links: [graphql.org](https://graphql.org/), [How to GraphQL](https://www.howtographql.com/basics/3-big-picture/)
