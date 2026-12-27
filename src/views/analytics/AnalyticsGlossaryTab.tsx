import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import {
  GLOSSARY_CATEGORIES,
  GLOSSARY_LIST,
  GlossaryCategory,
} from './analyticsDocs';

export const AnalyticsGlossaryTab: React.FC = () => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'ALL' | GlossaryCategory>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GLOSSARY_LIST.filter((entry) => {
      if (category !== 'ALL' && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q) ||
        entry.whatItIs.toLowerCase().includes(q) ||
        entry.formula.toLowerCase().includes(q) ||
        entry.howToRead.toLowerCase().includes(q) ||
        entry.commonTrap.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  return (
    <div className="space-y-2.5">
      <Panel
        code="GLOSS"
        title="Institutional Analytics Glossary & Formula Reference"
        headerRight={
          <span className="font-num text-[10px] text-[var(--t-muted)]">
            {filtered.length} / {GLOSSARY_LIST.length} ENTRIES
          </span>
        }
        bodyClassName="space-y-2.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-3.5 h-3.5 text-[var(--t-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search metrics, formulas, traps (e.g. SQN, Sortino, tail)..."
              className="term-input w-full pl-7"
              aria-label="Search analytics glossary"
            />
          </div>
          <div className="flex flex-wrap border border-[var(--t-border)] bg-[var(--t-bg)]">
            {(['ALL', ...GLOSSARY_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2 py-1 text-[10px] font-num font-bold uppercase border-r border-[var(--t-border)] last:border-r-0 cursor-pointer ${
                  category === cat
                    ? 'bg-[var(--t-accent)] text-[#000000]'
                    : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </Panel>

      {filtered.length === 0 ? (
        <SmallSampleBanner
          count={0}
          minRecommended={1}
          insufficient
          reason="No glossary entries match the current search filter. Clear search or switch category to ALL."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {filtered.map((item) => (
            <Panel
              key={item.key}
              code={item.category.split(' ')[0].toUpperCase()}
              title={item.title}
              collapsible={false}
              maximizable={false}
              bodyClassName="space-y-2 text-[11px] leading-snug"
            >
              <div>
                <div className="text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">
                  What it is
                </div>
                <p className="text-[var(--t-text)] mt-0.5">{item.whatItIs}</p>
              </div>
              <div>
                <div className="text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">Formula</div>
                <code className="block mt-0.5 px-2 py-1 bg-[var(--t-bg)] border border-[var(--t-rule)] font-num text-[10.5px] text-[var(--t-accent)] whitespace-pre-wrap break-words">
                  {item.formula}
                </code>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-[var(--t-rule)]">
                <div>
                  <div className="text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">
                    How to read it
                  </div>
                  <p className="text-[var(--t-text)] mt-0.5">{item.howToRead}</p>
                </div>
                <div>
                  <div className="text-[9.5px] uppercase font-bold text-[var(--t-loss)]">
                    Common trap
                  </div>
                  <p className="text-[var(--t-text)] mt-0.5">{item.commonTrap}</p>
                </div>
              </div>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
};
