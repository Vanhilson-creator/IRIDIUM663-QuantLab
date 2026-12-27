import { runAllGoldenTests } from '../src/core/goldenTests';
import { runAnalyticsGoldenTests } from '../src/core/analytics/goldenTests';
import { runPhase5GoldenTests } from '../src/core/analytics/phase5GoldenTests';
import { runPhase6GoldenTests } from '../src/core/analytics/phase6GoldenTests';
import { runDatabentoGoldenTests } from '../src/core/databentoGoldenTests';
import { runDataQualityGoldenTests } from '../src/core/dataQualityGoldenTests';
import { runLiveFeedGoldenTests } from '../src/core/liveFeedGoldenTests';
import { runReliabilityGoldenTests } from '../src/core/reliabilityGoldenTests';
import { runAlpacaGoldenTests } from '../src/core/alpacaGoldenTests';
import { runEquityExecutionGoldenTests } from '../src/core/equityExecutionGoldenTests';
import { runEquityStageCGoldenTests } from '../src/core/equityStageCGoldenTests';
import { runTargetedFixesGoldenTests } from '../src/core/targetedFixesGoldenTests';
import { runStrategySpecStage1Tests } from '../src/core/strategySpecGoldenTests';
import { runStrategyPresetsStage2Tests } from '../src/core/strategyPresetsGoldenTests';
import { runStrategyTranslatorStage3Tests } from '../src/core/strategyTranslatorGoldenTests';
import { runStrategyVersioningStage4Tests } from '../src/core/strategyVersioningStage4Tests';

const results = runAllGoldenTests();
let passed = 0;

for (const r of results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}`);
}

const analyticsResults = runAnalyticsGoldenTests();
for (const r of analyticsResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}`);
}

const phase5Results = runPhase5GoldenTests();
for (const r of phase5Results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const phase6Results = runPhase6GoldenTests();
for (const r of phase6Results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const databentoResults = runDatabentoGoldenTests();
for (const r of databentoResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const dataQualityResults = runDataQualityGoldenTests();
for (const r of dataQualityResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const liveFeedResults = runLiveFeedGoldenTests();
for (const r of liveFeedResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const reliabilityResults = runReliabilityGoldenTests();
for (const r of reliabilityResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const alpacaResults = runAlpacaGoldenTests();
for (const r of alpacaResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const equityExecResults = runEquityExecutionGoldenTests();
for (const r of equityExecResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const equityStageCResults = runEquityStageCGoldenTests();
for (const r of equityStageCResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const targetedFixResults = runTargetedFixesGoldenTests();
for (const r of targetedFixResults) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const specStage1Results = runStrategySpecStage1Tests();
for (const r of specStage1Results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const presetStage2Results = runStrategyPresetsStage2Tests();
for (const r of presetStage2Results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const translatorStage3Results = runStrategyTranslatorStage3Tests();
for (const r of translatorStage3Results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const versioningStage4Results = runStrategyVersioningStage4Tests();
for (const r of versioningStage4Results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  if (r.passed) passed++;
  console.log(`${status} ${r.id} ${r.name}${r.passed ? '' : ` | expected: ${r.expectedSummary} | actual: ${r.actualSummary}`}`);
}

const total =
  results.length +
  analyticsResults.length +
  phase5Results.length +
  phase6Results.length +
  databentoResults.length +
  dataQualityResults.length +
  liveFeedResults.length +
  reliabilityResults.length +
  alpacaResults.length +
  equityExecResults.length +
  equityStageCResults.length +
  targetedFixResults.length +
  specStage1Results.length +
  presetStage2Results.length +
  translatorStage3Results.length +
  versioningStage4Results.length;
console.log(`total ${total} passed ${passed}`);

if (passed !== total) {
  process.exit(1);
}
