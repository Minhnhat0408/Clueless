---
id: sd-127-wide-column-store
domain: sd
title: Wide-Column Stores
order: 127
section: Databases
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://www.read.seas.harvard.edu/~kohler/class/cs239-w08/chang06bigtable.pdf
  - https://clickhouse.com/
  - https://clickhouse.com/docs/intro
  - https://github.com/ClickHouse/ClickHouse
  - https://www.youtube.com/watch?v=6mmQUOmA-T0&list=PL0Z2YDlm0b3gtIdcZI3B_8bMJclDOvY8s
  - https://cassandra.apache.org/_/index.html
  - https://www.tutorialspoint.com/cassandra/cassandra_quick_guide.htm
  - https://www.youtube.com/watch?v=J-cSy5MeMOA
  - https://www.scylladb.com/
  - https://github.com/scylladb/scylladb
  - https://risingwave.com/blog/understanding-scylladb-a-comprehensive-overview/
  - https://www.youtube.com/watch?v=JPkrdWMVpPk
roadmapSummary: A wide column store organizes data into rows and columns, but unlike a relational table, different rows can have different columns, and columns can be grouped for efficient reads and writes. This structure works well for large-scale write-heavy workloads that need fast access to specific columns across huge amounts of data. Cassandra and HBase are common examples.
---
