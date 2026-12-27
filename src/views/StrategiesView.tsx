import React from 'react';
import { Play, Plus, Save, Undo2, Zap } from 'lucide-react';
import { RuleBuilder } from '../components/RuleBuilder';
import { Panel } from '../components/terminal';
import { shortHash } from '../core/math';
import { StrategyRail } from './strategies/StrategyRail';
import { StrategyEditorTab } from './strategies/StrategyEditorTab';
import { StrategyDiffTab, StrategySignalsTab } from './strategies/StrategySignalsAndDiff';
import { StrategyGatesTab, StrategyPythonTab } from './strategies/StrategyPythonAndGates';
import { UnifiedSpecEditorPanel } from './strategies/UnifiedSpecEditorPanel';
import { createDefaultStrategySpec } from '../core/strategySpec';
import { isCfdStrategy, StratTab, useStrategyActions } from './strategies/useStrategyActions';

export interface StrategiesViewProps {
  envMode?: 'futures' | 'cfd';
}

export const StrategiesView: React.FC<StrategiesViewProps> = ({ envMode = 'futures' }) => {
  const s = useStrategyActions(envMode);
  const { ws, strategy, activeVersion, gateAudit } = s;

  if (!strategy || !activeVersion || !gateAudit) {
    return (
      <Panel code="STRAT" title="Strategies" collapsible={false} maximizable={false}>
        <div className="py-8 text-center text-[11.5px] font-num text-[var(--t-muted)]">No strategies loaded.</div>
      </Panel>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
      <StrategyRail
        strategies={ws.meta.strategies}
        filteredStrategies={s.filteredStrategies}
        selectedStrategy={strategy}
        activeVersion={activeVersion}
        stratFilter={s.stratFilter}
        isCfdStrategy={isCfdStrategy}
        creating={s.creating}
        newName={s.newName}
        newDesc={s.newDesc}
        newCat={s.newCat}
        onSetCreating={s.setCreating}
        onSetNewName={s.setNewName}
        onSetNewDesc={s.setNewDesc}
        onSetNewCat={s.setNewCat}
        onCreate={s.handleCreate}
        onOpenComposer={() => s.setTab('composer')}
        onSetFilter={(mode) => {
          s.setStratFilter(mode);
          const nextList = ws.meta.strategies.filter((x) =>
            mode === 'CFD' ? isCfdStrategy(x) : mode === 'FUT' ? !isCfdStrategy(x) : true
          );
          if (nextList.length > 0 && !nextList.some((x) => x.id === s.selectedStratId)) {
            s.setSelectedStratId(nextList[0].id);
          }
        }}
        onSelectStrategy={s.setSelectedStratId}
        onDeleteStrategy={(id) => {
          ws.deleteStrategy(id);
          if (id === s.selectedStratId) {
            const fallback = ws.meta.strategies.find((x) => x.id !== id);
            if (fallback) s.setSelectedStratId(fallback.id);
          }
        }}
      />

      <div className="xl:col-span-9 space-y-3 min-w-0">
        <div className="border border-[var(--t-border)] bg-[var(--t-panel)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-num text-[10px] text-[var(--t-muted)]">
              <span className="text-[var(--t-accent)] font-bold">{activeVersion.interfaceVersion}</span>
              <span>·</span>
              <span>hash {shortHash(activeVersion.codeHash)}</span>
              <span>·</span>
              <span>{strategy.promotionStage.replace(/_/g, ' ')}</span>
            </div>
            <h1 className="text-[14px] font-bold uppercase tracking-[0.03em] text-[var(--t-text)] mt-0.5">{strategy.name}</h1>
            <p className="text-[11px] text-[var(--t-muted)] mt-0.5">{strategy.description}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {activeVersion.builderBlueprint && (
              <button
                type="button"
                onClick={() => {
                  s.setBpToLoad(activeVersion.builderBlueprint || null);
                  s.setBpLoadKey((k) => k + 1);
                  s.setTab('composer');
                  ws.pushToast(`Loaded saved Rule Blueprint for ${strategy.name} v${activeVersion.version}.`, 'success');
                }}
                className="term-btn-secondary inline-flex items-center gap-1 border-[var(--t-gain)] text-[var(--t-gain)]"
              >
                <Save className="w-3.5 h-3.5" /> Edit Saved Rules
              </button>
            )}
            {strategy.name.toLowerCase().includes('opening range') && (
              <button
                type="button"
                onClick={() => {
                  s.setOrbLoadKey((k) => k + 1);
                  s.setTab('composer');
                  ws.pushToast('Opening Range (ORB) base rules loaded in Composer.', 'success');
                }}
                className="term-btn-secondary inline-flex items-center gap-1 border-[var(--t-cyan)] text-[var(--t-cyan)]"
              >
                <Plus className="w-3.5 h-3.5" /> Customize ORB
              </button>
            )}
            {activeVersion.parentVersionId && (
              <button
                type="button"
                onClick={() => ws.restoreStrategyVersion(strategy.id, activeVersion.parentVersionId!)}
                className="term-btn-secondary inline-flex items-center gap-1 border-[var(--t-cyan)] text-[var(--t-cyan)]"
                title="Non-destructive undo: switches active version back to parent while keeping history & DSR variants intact"
              >
                <Undo2 className="w-3.5 h-3.5" /> Undo
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await s.handleQuickBacktest();
                s.setTab('editor');
              }}
              className="term-btn-secondary inline-flex items-center gap-1 border-[var(--t-accent)] text-[var(--t-accent)]"
            >
              <Zap className="w-3.5 h-3.5" /> Smoke Test
            </button>
            <button type="button" onClick={() => ws.setNavScreen('backtests')} className="term-btn-primary inline-flex items-center gap-1">
              <Play className="w-3.5 h-3.5" /> Run in Backtester
            </button>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-0 border border-[var(--t-border)] bg-[var(--t-titlebar)] w-fit" aria-label="Strategy sections">
          {([
            ['spec', 'SPEC / PLAIN ENGLISH'],
            ['editor', 'TYPESCRIPT IDE'],
            ['composer', 'RULE COMPOSER'],
            ['signals', 'SIGNAL PREVIEW'],
            ['diff', `DIFF (${strategy.versions.length})`],
            ['python', 'PYTHON SPEC'],
            ['gates', `GATES (${gateAudit.passed}/5)`],
          ] as Array<[StratTab, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => s.setTab(id)}
              className={`px-2.5 py-1.5 text-[10px] font-num font-bold uppercase tracking-[0.03em] border-r border-[var(--t-border)] last:border-r-0 cursor-pointer whitespace-nowrap ${
                s.tab === id
                  ? 'bg-[var(--t-accent)] text-[var(--t-bg)]'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)] hover:bg-[var(--t-hover)]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {s.tab === 'spec' && (
          <UnifiedSpecEditorPanel
            strategy={strategy}
            activeVersion={activeVersion}
            initialSpec={activeVersion.spec ?? createDefaultStrategySpec({ name: strategy.name })}
            onConfirmSaveSpec={(nextSpec, meta) => {
              ws.saveStrategySpecVersion(strategy.id, nextSpec, meta);
            }}
          />
        )}

        {s.tab === 'editor' && (
          <StrategyEditorTab
            codeDraft={s.codeDraft}
            warmupDraft={s.warmupDraft}
            paramsDraft={s.paramsDraft}
            changelog={s.changelog}
            previewSymbol={s.previewDataset?.symbol || 'MES'}
            quickResult={s.quickResult}
            cfdGuardrailWarnings={s.cfdGuardrailWarnings}
            validationResult={s.validationResult}
            onSetCodeDraft={s.setCodeDraft}
            onSetWarmupDraft={s.setWarmupDraft}
            onSetChangelog={s.setChangelog}
            onValidate={() => void s.handleValidate()}
            onQuickBacktest={() => void s.handleQuickBacktest()}
            onSaveVersion={s.handleSaveVersion}
            onAddParam={() =>
              s.setParamsDraft((prev) => [
                ...prev,
                { key: `param${prev.length + 1}`, label: `Parameter ${prev.length + 1}`, type: 'number', defaultValue: 1, min: 0, max: 100, step: 1, unit: '', description: 'Custom strategy parameter.' },
              ])
            }
            onUpdateParam={(idx, patch) => s.setParamsDraft((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)))}
            onRemoveParam={(idx) => s.setParamsDraft((prev) => prev.filter((_, i) => i !== idx))}
          />
        )}

        {s.tab === 'composer' && (
          <RuleBuilder
            autoLoadOrbKey={s.orbLoadKey}
            loadBlueprint={s.bpToLoad}
            loadBlueprintKey={s.bpLoadKey}
            onCompileToEditor={(code, params, warmup, note, blueprint) => {
              s.setCodeDraft(code);
              s.setParamsDraft(params);
              s.setWarmupDraft(warmup);
              s.setChangelog(note);
              s.setPendingBlueprint(blueprint as unknown as Record<string, any>);
              s.setValidationResult(null);
              s.setTab('editor');
              ws.pushToast('Loaded custom rules into IDE (blueprint attached).', 'success');
            }}
            onCreateNewStrategy={(name, desc, cat, code, params, warmup, note, blueprint) => {
              const created = ws.createStrategy(name, desc, cat, { code, params, warmupBars: warmup, changelog: note, builderBlueprint: blueprint as unknown as Record<string, any> });
              s.setSelectedStratId(created.id);
              s.setCodeDraft(code);
              s.setParamsDraft(params);
              s.setWarmupDraft(warmup);
              s.setTab('editor');
            }}
            onTestDraft={s.handleTestDraft}
          />
        )}

        {s.tab === 'signals' && (
          <StrategySignalsTab
            previewBars={s.previewBars}
            previewSignals={s.previewSignals}
            previewDecisions={s.previewDecisions}
            symbol={s.previewDataset?.symbol || 'MES'}
            timeframe={s.previewDataset?.timeframe || '15m'}
          />
        )}

        {s.tab === 'diff' && (
          <StrategyDiffTab
            strategy={strategy}
            activeVersion={activeVersion}
            diffBaseIdx={s.diffBaseIdx}
            diffHeadIdx={s.diffHeadIdx}
            onSetDiffBaseIdx={s.setDiffBaseIdx}
            onSetDiffHeadIdx={s.setDiffHeadIdx}
            onRestoreVersion={(verId) => ws.restoreStrategyVersion(strategy.id, verId)}
          />
        )}

        {s.tab === 'python' && (
          <StrategyPythonTab strategy={strategy} activeVersion={activeVersion} pySpec={s.pySpec} />
        )}

        {s.tab === 'gates' && (
          <StrategyGatesTab
            strategy={strategy}
            audit={gateAudit}
            onUpdateStage={(nextStage, gateId, passed) => {
              ws.updatePromotionStage(strategy.id, nextStage, gateId, passed);
              if (!gateId) ws.pushToast(`Promotion stage updated to "${nextStage.replace(/_/g, ' ')}".`, 'info');
            }}
          />
        )}
      </div>
    </div>
  );
};
