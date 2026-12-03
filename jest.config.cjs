/** @type {import("jest").Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: ["**/*.test.ts"],
  clearMocks: true,
  // better-sqlite3 のファイルをテスト間で共有する。並列だとロックする。
  maxWorkers: 1,
  moduleFileExtensions: ["ts", "js", "json"],
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      { tsconfig: { module: "commonjs", esModuleInterop: true, isolatedModules: true } },
    ],
  },
};
