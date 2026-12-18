// The sentences stay in the spec repo: the features are read from the
// pinned fetch, and this repository owns only the glue under steps/.
export default {
  paths: [".contracts/specs/greeter/features/*.feature"],
  import: ["steps/*.mjs"],
  format: ["progress", `json:${process.env.SYSSPEC_RESULTS ?? ".null-results.json"}`],
};
