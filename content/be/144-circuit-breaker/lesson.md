---
id: be-144-circuit-breaker
domain: be
title: Circuit Breaker
order: 144
section: Building For Scale
planned: true
roadmap: https://roadmap.sh/backend
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/circuit-breaker
  - https://github.com/resilience4j/resilience4j
  - https://aerospike.com/blog/circuit-breaker-pattern/
  - https://www.youtube.com/watch?v=ADHcBxEXvFA
  - https://en.wikipedia.org/wiki/Circuit_breaker_design_pattern
  - https://medium.com/geekculture/design-patterns-for-microservices-circuit-breaker-pattern-276249ffab33
roadmapSummary: "Circuit breaker pattern protects systems from failures by temporarily stopping operations when overloaded. Has three states: closed (normal), open (stopped operations), and half-open (testing recovery). Prevents cascading failures in distributed systems."
---
