// Vite `?raw` imports (e.g. scripts/report-queries.sql in report-queries.test.ts).
declare module "*?raw" {
  const text: string;
  export default text;
}
