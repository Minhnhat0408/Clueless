---
id: sd-147-busy-database
domain: sd
title: Busy Database
order: 147
section: Performance Antipatterns
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/antipatterns/busy-database/
roadmapSummary: The busy database antipattern occurs when too much processing logic, such as complex computations or business rules, runs inside the database instead of the application layer. This overloads the database with work it is not optimized for and limits how well it can scale. Moving that logic into the application tier frees up the database to focus on data storage and retrieval.
---
