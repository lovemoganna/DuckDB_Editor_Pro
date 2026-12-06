import React from 'react';
import { FilePlus, Upload } from 'lucide-react';
import './WorkspaceWelcome.css';

interface Props {
  hasTables: boolean;
  onImport: () => void;
  onNewQuery: () => void;
}

export function WorkspaceWelcome({ hasTables, onImport, onNewQuery }: Props) {
  return (
    <section className="workspace-welcome workspace-empty-work" aria-labelledby="workspace-resources-title">
      <div className="workspace-welcome-intro">
        <div>
          <h2 id="workspace-resources-title">{hasTables ? '准备开始分析' : '从数据开始'}</h2>
          <p className="welcome-description">
            {hasTables ? '导入数据后即可开始分析，也可以直接编写 SQL。' : '导入文件，预览字段后开始查询与分析。'}
          </p>
        </div>
      </div>
      <div className="workspace-welcome-drop">
        <button type="button" className="workspace-welcome-import" aria-describedby="workspace-import-formats" onClick={onImport}>
          <Upload size={20} aria-hidden="true" />导入数据
        </button>
        <p>或拖入文件</p>
        <p id="workspace-import-formats" className="workspace-welcome-formats">CSV · Excel · JSON · Parquet · DuckDB</p>
      </div>
      <button type="button" className="workspace-welcome-query" onClick={onNewQuery}>
        <FilePlus size={20} aria-hidden="true" /><span>新建查询</span>
      </button>
    </section>
  );
}
