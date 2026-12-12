---
id: be-014-n1-problem
domain: be
title: N+1 Problem
order: 14
section: Relational Databases
planned: true
roadmap: https://roadmap.sh/backend
sources:
  - https://medium.com/doctolib/understanding-and-fixing-n-1-query-30623109fe89
  - https://planetscale.com/blog/what-is-n-1-query-problem-and-how-to-solve-it
  - https://www.youtube.com/watch?v=qPfAQY_RahA
roadmapSummary: The N+1 problem occurs when an application retrieves a list then performs additional queries for each item's related data. Results in inefficient query multiplication (1 + N queries instead of optimized joins). Severely impacts performance with larger datasets. Solved through query optimization, joins, or batching techniques.
---
