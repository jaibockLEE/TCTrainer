import { TABS, TOOL_LIST, type ToolId } from '../lib/labels'
import { CameraTool } from './CameraTool'
import { Dictionary } from './Dictionary'
import { HandwritingTool } from './HandwritingTool'
import './settings.css'
import './tools.css'

/**
 * The Tools tab: a list of tools (rows like the Settings list); a row opens that tool's page. App owns which tool is open and
 * its browser-history entry, so the phone's Back button returns to this list.
 */
export function ToolsView({ tool, onTool }: { tool?: ToolId; onTool: (tool?: ToolId) => void }) {
  if (tool === 'dictionary') return <Dictionary onBack={() => onTool(undefined)} />
  if (tool === 'camera') return <CameraTool onBack={() => onTool(undefined)} />
  if (tool === 'handwriting') return <HandwritingTool onBack={() => onTool(undefined)} />
  return (
    <section className="tools panel" aria-labelledby="tools-h">
      <h2 id="tools-h">{TABS.tools}</h2>
      <ul className="settings-rows">
        {TOOL_LIST.map((t) => (
          <li key={t.id}>
            <button type="button" className="settings-row" data-tool={t.id} aria-describedby={`tool-sub-${t.id}`} onClick={() => onTool(t.id)}>
              <span className="tools-icon" lang="zh-TW" aria-hidden="true">{t.icon}</span>
              <span className="settings-row-text">
                <span className="settings-row-title">{t.title}</span>
                <span className="settings-row-sub" id={`tool-sub-${t.id}`}>{t.sub}</span>
              </span>
              <span className="settings-chev" aria-hidden="true">›</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
