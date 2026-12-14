import { ArrowUpRight, SquareTerminal, Upload } from 'lucide-react';
import { ColumnarScene } from './ColumnarScene';
import './WorkspaceWelcome.css';

interface Props {
  showWelcome: boolean;
  onImport?: () => void;
  onNewQuery: () => void;
}

export function WorkspaceWelcome({ showWelcome, onImport, onNewQuery }: Props) {
  return (
    <section
      className={`studio-masthead${showWelcome ? ' studio-masthead--welcome' : ''}`}
      aria-labelledby="studio-masthead-title"
    >
      <div className="studio-masthead-copy">
        <h2 id="studio-masthead-title" className="studio-masthead-title">DuckDB Studio</h2>
        {showWelcome && <h3 className="studio-masthead-start">从数据开始</h3>}
        <p className="studio-masthead-description">
          {showWelcome ? '导入文件、预览字段，然后用 SQL 探索数据。' : '查询当前数据库，或从下方继续已有草稿与分析。'}
        </p>
        <div className="studio-masthead-actions">
          {showWelcome && onImport && <ImportButton primary onImport={onImport} />}
          <button
            type="button"
            className={`studio-action${showWelcome && onImport ? '' : ' studio-action--primary'}`}
            onClick={onNewQuery}
          >
            <SquareTerminal size={17} aria-hidden="true" />新建查询
          </button>
          {!showWelcome && onImport && <ImportButton onImport={onImport} />}
        </div>
        {showWelcome && onImport && (
          <p id="workspace-import-formats" className="studio-import-formats">支持拖入 CSV、Excel、JSON、Parquet 或 DuckDB 文件。</p>
        )}
      </div>
      <ColumnarScene />
    </section>
  );
}

function ImportButton({ onImport, primary = false }: { onImport: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      className={`studio-action${primary ? ' studio-action--primary' : ''}`}
      aria-describedby={primary ? 'workspace-import-formats' : undefined}
      onClick={onImport}
    >
      <Upload size={17} aria-hidden="true" />导入数据
      {primary && <ArrowUpRight className="studio-action-arrow" size={17} aria-hidden="true" />}
    </button>
  );
}
