---
id: sd-131-denormalization
domain: sd
title: Denormalization
order: 131
section: Databases
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://en.wikipedia.org/wiki/Denormalization
roadmapSummary: Denormalization is the practice of adding redundant data to a database schema to reduce the number of joins needed for common queries. This trades some storage space and write complexity for faster reads, since related data can be fetched in a single query instead of several. It is a common technique when read performance matters more than storage efficiency.
---
