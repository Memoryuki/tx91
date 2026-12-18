// Compatibility entry point: the UI now publishes containers, not single files.
// Mocked public acceptance never writes production; native mode is loopback-only.
require(process.env.TEST_MOCK==='1'?'./content-public-test.cjs':'./content-test.cjs');
