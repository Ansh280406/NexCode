import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen
} from 'lucide-react';
import { useState } from 'react';

function TreeNode({ depth, node, onSelect, selectedPath }) {
  const [isOpen, setIsOpen] = useState(depth < 1);
  const isDirectory = node.type === 'directory';
  const isSelected = selectedPath === node.path;

  function handleClick() {
    if (isDirectory) setIsOpen((current) => !current);
    else onSelect(node);
  }

  return (
    <li>
      <button
        className={`tree-row${isSelected ? ' is-selected' : ''}`}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
        type="button"
        onClick={handleClick}
        title={node.path}
      >
        {isDirectory ? (
          <>
            {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {isOpen ? <FolderOpen size={16} /> : <Folder size={16} />}
          </>
        ) : (
          <>
            <span className="tree-indent" />
            <FileCode2 size={15} />
          </>
        )}
        <span>{node.name}</span>
      </button>
      {isDirectory && isOpen && node.children?.length > 0 && (
        <ul>
          {node.children.map((child) => (
            <TreeNode
              key={child.path}
              depth={depth + 1}
              node={child}
              onSelect={onSelect}
              selectedPath={selectedPath}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function FileTree({ nodes, onSelect, selectedPath }) {
  if (!nodes.length) {
    return <p className="sidebar-empty">No files yet</p>;
  }

  return (
    <ul className="file-tree">
      {nodes.map((node) => (
        <TreeNode
          key={node.path}
          depth={0}
          node={node}
          onSelect={onSelect}
          selectedPath={selectedPath}
        />
      ))}
    </ul>
  );
}
