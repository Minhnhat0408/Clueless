# Lộ trình kỹ thuật (roadmap.sh Backend + System Design)

> File này do `npm run roadmap:skeleton` sinh ra từ `content/roadmap/curation.yaml`. Muốn đổi: sửa curation.yaml rồi chạy lại, đừng sửa tay file này.
> Nguồn: dữ liệu chính thức roadmap.sh (thứ tự theo vị trí node) + nội dung node trong `github.com/nilbuild/developer-roadmap`.

## Tóm tắt

| | Số lượng |
|---|---|
| Node roadmap Backend (topic + subtopic) | 155 |
| Node roadmap System Design (topic + subtopic) | 147 |
| Tổng node | 302 |
| Giữ (thành một mục trong lộ trình) | 160 |
| Gộp vào mục khác | 135 |
| Bỏ | 7 |
| Mục trong lộ trình | 160 (159 planned + 1 slot "Database Indexes" = 4 bài đã có) |
| Số `order` dùng trong track tech | 163 |

Thứ tự section: Internet → Communication → Frontend Basics → Pick a Backend Language → Version Control Systems → Repo Hosting Services → Relational Databases → APIs → Authentication → Caching → Web Servers → Content Delivery Networks → Load Balancers → Web Security → Security Patterns → AI in Development → CI / CD → Databases → Testing → Containerization → Message Brokers → Background Jobs → Asynchronism → Architectural Patterns → System Design Basics → Application Layer → Cloud Design Patterns → Design & Implementation → Messaging → Search Engines → Real-Time Data → Scaling Databases → Availability & Consistency → NoSQL Databases → Databases → Data Management → Building For Scale → Idempotent Operations → Performance Antipatterns → Monitoring → Reliability Patterns

## Thứ tự

| Order | Tiêu đề | Section | Nguồn | Quyết định | Bài có sẵn |
|---|---|---|---|---|---|
| 1 | What is Backend Development? ← "Introduction" | Internet | BE | keep |  |
| 2 | How does the internet work? | Internet | BE | keep |  |
| 3 | What is HTTP? | Internet | BE+SD | keep + gộp: HTTP (SD) |  |
| 4 | What is hosting? | Internet | BE | keep |  |
| 5 | Domain Names & DNS ← "DNS and how it works?" | Internet | BE+SD | keep + gộp: What is Domain Name? (BE), Domain Name System (SD) |  |
| 6 | Browsers and how they work? | Internet | BE | keep |  |
| 7 | TCP & UDP ← "TCP" | Communication | SD | keep + gộp: Communication (SD), UDP (SD) |  |
| 8 | Frontend Basics | Frontend Basics | BE | keep + gộp: HTML (BE), CSS (BE), JavaScript (BE) |  |
| 9 | Pick a Backend Language | Pick a Backend Language | BE | keep + gộp: JavaScript (BE), Go (BE), Python (BE), Ruby (BE), Java (BE), C# (BE), PHP (BE), Rust (BE) |  |
| 10 | Version Control & Git ← "Version Control Systems" | Version Control Systems | BE | keep + gộp: Git (BE) |  |
| 11 | Repo Hosting Services | Repo Hosting Services | BE | keep + gộp: GitHub (BE), GitLab (BE) |  |
| 12 | Relational Databases | Relational Databases | BE+SD | keep + gộp: MySQL (BE), PostgreSQL (BE), MariaDB (BE), SQLite (BE), MS SQL (BE), Oracle (BE), More about Databases (BE), Databases (SD) |  |
| 13 | Database Migrations ← "Migrations" | Relational Databases | BE | keep |  |
| 14 | N+1 Problem | Relational Databases | BE | keep |  |
| 15 | APIs ← "Learn about APIs" | APIs | BE | keep + gộp: SOAP (BE) |  |
| 16 | REST APIs ← "REST" | APIs | BE+SD | keep + gộp: REST (SD), JSON APIs (BE) |  |
| 17 | RPC & gRPC ← "gRPC" | APIs | BE+SD | keep + gộp: RPC (SD), gRPC (SD) |  |
| 18 | GraphQL | APIs | BE+SD | keep + gộp: GraphQL (SD) |  |
| 19 | OpenAPI Specs ← "Open API Specs" | APIs | BE | keep |  |
| 20 | Authentication | Authentication | BE | keep + gộp: Basic Authentication (BE) |  |
| 21 | JWT | Authentication | BE | keep |  |
| 22 | OAuth | Authentication | BE | keep |  |
| 23 | Token Authentication | Authentication | BE | keep |  |
| 24 | Cookie-based Auth ← "Cookie Based Auth" | Authentication | BE | keep |  |
| 25 | OpenID Connect ← "OpenID" | Authentication | BE+SD | keep + gộp: Federated Identity (SD) |  |
| 26 | SAML | Authentication | BE | keep |  |
| 27 | Caching | Caching | BE+SD | keep + gộp: Caching (SD) |  |
| 28 | HTTP Caching | Caching | BE+SD | keep + gộp: Client Caching (SD) |  |
| 29 | Caching Strategies (cache-aside, write-through, write-behind, refresh-ahead) ← "Cache Aside" | Caching | SD | keep + gộp: Refresh Ahead (SD), Write-behind (SD), Write-through (SD), Cache-Aside (SD) |  |
| 30 | Server-side Caching (application, database, web server) ← "Application Caching" | Caching | SD+BE | keep + gộp: Redis (BE), Memcached (BE), Web Server Caching (SD), Database Caching (SD) |  |
| 31 | Web Servers ← "Learn about Web Servers" | Web Servers | BE | keep + gộp: Nginx (BE), Apache (BE), Caddy (BE), MS IIS (BE) |  |
| 32 | Content Delivery Networks (CDN) ← "Content Delivery Networks" | Content Delivery Networks | SD | keep + gộp: CDN Caching (SD), Pull CDNs (SD), Push CDNs (SD) |  |
| 33 | Load Balancers | Load Balancers | SD | keep |  |
| 34 | Load Balancer vs Reverse Proxy ← "LB vs Reverse Proxy" | Load Balancers | SD | keep |  |
| 35 | Load Balancing Algorithms | Load Balancers | SD | keep |  |
| 36 | Layer 4 vs Layer 7 Load Balancing ← "Layer 7 Load Balancing" | Load Balancers | SD | keep + gộp: Layer 4 Load Balancing (SD) |  |
| 37 | Horizontal Scaling | Load Balancers | SD | keep |  |
| 38 | Web Security | Web Security | BE+SD | keep + gộp: Security (SD) |  |
| 39 | Hashing Algorithms (MD5, SHA, scrypt, bcrypt) ← "MD5" | Web Security | BE | keep + gộp: SHA (BE), scrypt (BE), bcrypt (BE) |  |
| 40 | OWASP Risks | Web Security | BE | keep |  |
| 41 | HTTPS & TLS ← "HTTPS" | Web Security | BE | keep + gộp: SSL/TLS (BE) |  |
| 42 | CORS | Web Security | BE | keep |  |
| 43 | Server Security | Web Security | BE | keep |  |
| 44 | Content Security Policy (CSP) ← "CSP" | Web Security | BE | keep |  |
| 45 | Gatekeeper | Security Patterns | SD | keep |  |
| 46 | Valet Key | Security Patterns | SD | keep + gộp: Valet Key (SD) |  |
| 47 | AI in Backend Development ← "Learn the Basics" | AI in Development | BE | keep + gộp: AI vs Traditional Coding (BE) |  |
| 48 | How LLMs work | AI in Development | BE | keep |  |
| 49 | Embeddings & Vectors ← "Embeddings" | AI in Development | BE | keep + gộp: Vectors (BE) |  |
| 50 | RAG (Retrieval-Augmented Generation) ← "RAGs" | AI in Development | BE | keep |  |
| 51 | AI Assisted Coding | AI in Development | BE | keep + gộp: Applications (BE), Code Reviews (BE), Refactoring (BE), Documentation Generation (BE) |  |
| 52 | Prompting Techniques | AI in Development | BE | keep |  |
| 53 | AI Agents ← "Agents" | AI in Development | BE | keep + gộp: Skills (BE) |  |
| 54 | MCP (Model Context Protocol) ← "MCP" | AI in Development | BE | keep |  |
| 55 | AI Integration Patterns ← "Integration Patterns" | AI in Development | BE | keep + gộp: Streaming (BE), Structured Outputs (BE), Function Calling (BE) |  |
| 56 | CI/CD ← "CI / CD" | CI / CD | BE | keep |  |
| 57 | Transactions | Databases | BE | keep |  |
| 58 | ORMs | Databases | BE | keep |  |
| 59 | ACID | Databases | BE | keep |  |
| 60 | Database Normalization ← "Normalization" | Databases | BE | keep |  |
| 61 | Database Failure Modes ← "Failure Modes" | Databases | BE | keep |  |
| 62 | Profiling Performance | Databases | BE | keep |  |
| 63 | Testing | Testing | BE | keep |  |
| 64 | Integration Testing | Testing | BE | keep |  |
| 65 | Unit Testing | Testing | BE | keep |  |
| 66 | Functional Testing | Testing | BE | keep |  |
| 67 | Containerization (LXC, Docker, Kubernetes) ← "LXC" | Containerization | BE | keep |  |
| 68 | Message Brokers & Queues ← "Message Brokers" | Message Brokers | BE+SD | keep + gộp: Kafka (BE), RabbitMQ (BE), Message Queues (SD) |  |
| 69 | Background Jobs | Background Jobs | SD | keep + gộp: Event-Driven (SD), Schedule Driven (SD), Returning Results (SD) |  |
| 70 | Asynchronism | Asynchronism | SD | keep |  |
| 71 | Task Queues | Asynchronism | SD | keep |  |
| 72 | Architectural Patterns | Architectural Patterns | BE | keep |  |
| 73 | Monolithic Apps ← "Monolith" | Architectural Patterns | BE | keep |  |
| 74 | Microservices | Architectural Patterns | BE+SD | keep + gộp: Microservices (SD) |  |
| 75 | SOA (Service-Oriented Architecture) ← "SOA" | Architectural Patterns | BE | keep |  |
| 76 | Serverless | Architectural Patterns | BE | keep |  |
| 77 | Service Mesh | Architectural Patterns | BE | keep |  |
| 78 | Twelve Factor Apps | Architectural Patterns | BE | keep |  |
| 79 | What is System Design? | System Design Basics | SD | keep + gộp: Introduction (SD) |  |
| 80 | How to approach System Design? | System Design Basics | SD | keep |  |
| 81 | Performance vs Scalability | System Design Basics | SD | keep |  |
| 82 | Latency vs Throughput | System Design Basics | SD | keep |  |
| 83 | Application Layer | Application Layer | SD | keep |  |
| 84 | Service Discovery | Application Layer | SD | keep |  |
| 85 | Cloud Design Patterns | Cloud Design Patterns | SD | keep + gộp: Design & Implementation (SD), Messaging (SD), Data Management (SD), Reliability Patterns (SD), Availability (SD), High Availability (SD), Resiliency (SD) |  |
| 86 | Strangler Fig | Design & Implementation | SD | keep |  |
| 87 | Sidecar | Design & Implementation | SD | keep |  |
| 88 | Static Content Hosting | Design & Implementation | SD | keep + gộp: Static Content Hosting (SD) |  |
| 89 | Leader Election | Design & Implementation | SD | keep + gộp: Leader Election (SD) |  |
| 90 | CQRS | Design & Implementation | SD | keep + gộp: CQRS (SD) |  |
| 91 | Pipes and Filters ← "Pipes & Filters" | Design & Implementation | SD | keep + gộp: Pipes and Filters (SD) |  |
| 92 | Ambassador | Design & Implementation | SD | keep |  |
| 93 | Gateway Routing, Offloading & Aggregation ← "Gateway Routing" | Design & Implementation | SD | keep + gộp: Gateway Offloading (SD), Gateway Aggregation (SD) |  |
| 94 | External Configuration Store ← "External Config Store" | Design & Implementation | SD | keep |  |
| 95 | Compute Resource Consolidation | Design & Implementation | SD | keep |  |
| 96 | Backends for Frontends (BFF) ← "Backends for Frontend" | Design & Implementation | SD | keep |  |
| 97 | Anti-Corruption Layer | Design & Implementation | SD | keep |  |
| 98 | Sequential Convoy | Messaging | SD | keep |  |
| 99 | Scheduling Agent Supervisor | Messaging | SD | keep + gộp: Scheduler Agent Supervisor (SD) |  |
| 100 | Queue-Based Load Leveling | Messaging | SD | keep + gộp: Queue-Based Load Leveling (SD), Queue-Based Load Leveling (SD) |  |
| 101 | Publisher/Subscriber | Messaging | SD | keep |  |
| 102 | Priority Queue | Messaging | SD | keep |  |
| 103 | Competing Consumers | Messaging | SD | keep |  |
| 104 | Choreography | Messaging | SD | keep |  |
| 105 | Claim Check | Messaging | SD | keep |  |
| 106 | Async Request Reply | Messaging | SD | keep |  |
| 107 | Search Engines (Elasticsearch, Solr) ← "Search Engines" | Search Engines | BE | keep + gộp: Elasticsearch (BE), Solr (BE) |  |
| 108 | Real-Time Data | Real-Time Data | BE | keep |  |
| 109 | Server Sent Events | Real-Time Data | BE | keep |  |
| 110 | WebSockets | Real-Time Data | BE | keep |  |
| 111 | Long / Short Polling | Real-Time Data | BE | keep |  |
| 112 | Scaling Databases | Scaling Databases | BE | keep |  |
| 113–116 | Database Indexes | Scaling Databases | BE | keep | đã có: be-01-database-indexes, be-02-clustered-index, be-03-composite-covering-index, be-04-index-cost-explain |
| 117 | Data Replication | Scaling Databases | BE+SD | keep + gộp: Replication (SD), Replication (SD) |  |
| 118 | Sharding Strategies | Scaling Databases | BE+SD | keep + gộp: Sharding (SD), Sharding (SD) |  |
| 119 | CAP Theorem | Scaling Databases | BE+SD | keep + gộp: CAP Theorem (SD) |  |
| 120 | Availability vs Consistency | Availability & Consistency | SD | keep |  |
| 121 | Consistency Patterns (weak, eventual, strong) ← "Consistency Patterns" | Availability & Consistency | SD | keep + gộp: Weak Consistency (SD), Eventual Consistency (SD), Strong Consistency (SD) |  |
| 122 | Availability Patterns (fail-over, replication) ← "Availability Patterns" | Availability & Consistency | SD | keep + gộp: Fail-Over (SD) |  |
| 123 | Availability in Numbers | Availability & Consistency | SD | keep |  |
| 124 | NoSQL Databases | NoSQL Databases | BE | keep + gộp: Firebase (BE), RethinkDB (BE), Influx DB (BE), TimescaleDB (BE) |  |
| 125 | Key-Value Stores ← "Key-Value Store" | Databases | SD+BE | keep + gộp: Redis (BE), DynamoDB (BE) |  |
| 126 | Document Stores ← "Document Store" | Databases | SD+BE | keep + gộp: MongoDB (BE), CouchDB (BE) |  |
| 127 | Wide-Column Stores ← "Wide Column Store" | Databases | SD+BE | keep + gộp: ClickHouse (BE), Cassandra (BE), ScyllaDB (BE) |  |
| 128 | Graph Databases | Databases | SD+BE | keep + gộp: Neo4j (BE), AWS Neptune (BE), DGraph (BE) |  |
| 129 | SQL vs NoSQL | Databases | SD | keep |  |
| 130 | Federation (functional partitioning) ← "Federation" | Databases | SD | keep |  |
| 131 | Denormalization | Databases | SD | keep |  |
| 132 | SQL Tuning | Databases | SD | keep |  |
| 133 | Materialized View | Data Management | SD | keep |  |
| 134 | Index Table | Data Management | SD | keep |  |
| 135 | Event Sourcing | Data Management | SD | keep |  |
| 136 | Building For Scale | Building For Scale | BE | keep |  |
| 137 | Observability | Building For Scale | BE | keep |  |
| 138 | Graceful Degradation | Building For Scale | BE | keep |  |
| 139 | Instrumentation & Telemetry ← "Instrumentation" | Building For Scale | BE+SD | keep + gộp: Telemetry (BE), Instrumentation (SD) |  |
| 140 | Throttling | Building For Scale | BE+SD | keep + gộp: Throttling (SD) |  |
| 141 | Monitoring | Building For Scale | BE+SD | keep + gộp: Monitoring (SD), Health Monitoring (SD), Availability Monitoring (SD), Performance Monitoring (SD), Security Monitoring (SD), Usage Monitoring (SD) |  |
| 142 | Backpressure | Building For Scale | BE+SD | keep + gộp: Back Pressure (SD) |  |
| 143 | Load Shifting ← "Loadshifting" | Building For Scale | BE | keep |  |
| 144 | Circuit Breaker | Building For Scale | BE+SD | keep + gộp: Circuit Breaker (SD), Circuit Breaker (SD) |  |
| 145 | Idempotent Operations | Idempotent Operations | SD | keep |  |
| 146 | Performance Antipatterns | Performance Antipatterns | SD | keep |  |
| 147 | Busy Database | Performance Antipatterns | SD | keep |  |
| 148 | Improper Instantiation | Performance Antipatterns | SD | keep |  |
| 149 | Busy Frontend | Performance Antipatterns | SD | keep |  |
| 150 | Monolithic Persistence | Performance Antipatterns | SD | keep |  |
| 151 | Chatty I/O | Performance Antipatterns | SD | keep |  |
| 152 | Noisy Neighbor | Performance Antipatterns | SD | keep |  |
| 153 | Retry Storm | Performance Antipatterns | SD | keep |  |
| 154 | Synchronous I/O | Performance Antipatterns | SD | keep |  |
| 155 | No Caching | Performance Antipatterns | SD | keep |  |
| 156 | Extraneous Fetching | Performance Antipatterns | SD | keep |  |
| 157 | Visualization & Alerts | Monitoring | SD | keep |  |
| 158 | Deployment Stamps | Reliability Patterns | SD | keep + gộp: Deployment Stamps (SD) |  |
| 159 | Geodes | Reliability Patterns | SD | keep + gộp: Geodes (SD) |  |
| 160 | Health Endpoint Monitoring | Reliability Patterns | SD | keep + gộp: Health Endpoint Monitoring (SD), Health Endpoint Monitoring (SD) |  |
| 161 | Bulkhead | Reliability Patterns | SD | keep + gộp: Bulkhead (SD) |  |
| 162 | Compensating Transaction | Reliability Patterns | SD | keep |  |
| 163 | Retry | Reliability Patterns | SD | keep |  |

## Bỏ

| Node | Roadmap | Lý do |
|---|---|---|
| Claude Code | BE | tên công cụ/sản phẩm AI cụ thể, không có khái niệm riêng |
| Grok Build | BE | tên công cụ/sản phẩm AI cụ thể, không có khái niệm riêng |
| Codex | BE | tên công cụ/sản phẩm AI cụ thể, không có khái niệm riêng |
| Copilot | BE | tên công cụ/sản phẩm AI cụ thể, không có khái niệm riêng |
| Gemini | BE | tên nhà cung cấp model, không có khái niệm riêng |
| OpenAI | BE | tên nhà cung cấp model, không có khái niệm riêng |
| Anthropic | BE | tên nhà cung cấp model, không có khái niệm riêng |
