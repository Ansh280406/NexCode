import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Trash2
} from 'lucide-react';
import { useEffect, useState } from 'react';

function TreeNode({
  depth,
  editable,
  expandAll,
  node,
  onAction,
  onContextMenu,
  onSelect,
  rootPath,
  selectedPath
}) {
  const [isOpen, setIsOpen] = useState(depth < 1);
  const isDirectory = node.type === 'directory';
  const isRoot = node.path === rootPath;
  const isSelected = selectedPath === node.path;
  const isExpanded = isOpen || expandAll;

  function handleClick() {
    if (isDirectory) setIsOpen((current) => !current);
    else onSelect(node);
  }

  return (
    <li>
      <div
        className={`tree-row${isSelected ? ' is-selected' : ''}`}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
        onContextMenu={(event) => onContextMenu(event, node)}
        title={`${node.path} (right-click for actions)`}
      >
        <button className="tree-row-main" type="button" onClick={handleClick}>
          {isDirectory ? (
            <>
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {isExpanded ? <FolderOpen size={16} /> : <Folder size={16} />}
            </>
          ) : (
            <>
              <span className="tree-indent" />
              <FileCode2 size={15} />
            </>
          )}
          <span>{node.name}</span>
        </button>

        {editable && (
          <div className="tree-row-actions">
            {isDirectory && (
              <>
                <button type="button" onClick={() => onAction('new-file', node)} title={`New file in ${node.name}`} aria-label={`New file in ${node.name}`}>
                  <FilePlus2 size={13} />
                </button>
                <button type="button" onClick={() => onAction('new-folder', node)} title={`New folder in ${node.name}`} aria-label={`New folder in ${node.name}`}>
                  <FolderPlus size={13} />
                </button>
              </>
            )}
            {!isRoot && (
              <>
                <button type="button" onClick={() => onAction('rename', node)} title={`Rename ${node.name}`} aria-label={`Rename ${node.name}`}>
                  <Pencil size={12} />
                </button>
                <button className="delete" type="button" onClick={() => onAction('delete', node)} title={`Delete ${node.name}`} aria-label={`Delete ${node.name}`}>
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {isDirectory && isExpanded && node.children?.length > 0 && (
        <ul>
          {node.children.map((child) => (
            <TreeNode
              key={child.path}
              depth={depth + 1}
              editable={editable}
              expandAll={expandAll}
              node={child}
              onAction={onAction}
              onContextMenu={onContextMenu}
              onSelect={onSelect}
              rootPath={rootPath}
              selectedPath={selectedPath}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function FileTree({
  editable,
  expandAll = false,
  nodes,
  onAction,
  onSelect,
  rootPath,
  selectedPath
}) {
  const [contextMenu, setContextMenu] = useState(null);

  useEffect(() => {
    if (!contextMenu) return undefined;

    function closeMenu() {
      setContextMenu(null);
    }

    window.addEventListener('click', closeMenu);
    window.addEventListener('blur', closeMenu);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('blur', closeMenu);
      window.removeEventListener('resize', closeMenu);
    };
  }, [contextMenu]);

  function openContextMenu(event, node) {
    if (!editable) return;
    event.preventDefault();
    setContextMenu({
      node,
      x: Math.min(event.clientX, window.innerWidth - 180),
      y: Math.min(event.clientY, window.innerHeight - 190)
    });
  }

  function performAction(action) {
    onAction(action, contextMenu.node);
    setContextMenu(null);
  }

  if (!nodes.length) {
    return <p className="sidebar-empty">No files yet</p>;
  }

  return (
    <>
      <ul className="file-tree">
        {nodes.map((node) => (
          <TreeNode
            key={node.path}
            depth={0}
            editable={editable}
            expandAll={expandAll}
            node={node}
            onAction={onAction}
            onContextMenu={openContextMenu}
            onSelect={onSelect}
            rootPath={rootPath}
            selectedPath={selectedPath}
          />
        ))}
      </ul>

      {contextMenu && (
        <div
          className="tree-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          onClick={(event) => event.stopPropagation()}
        >
          {contextMenu.node.type === 'directory' && (
            <>
              <button type="button" role="menuitem" onClick={() => performAction('new-file')}>New file</button>
              <button type="button" role="menuitem" onClick={() => performAction('new-folder')}>New folder</button>
              <span />
            </>
          )}
          {contextMenu.node.path !== rootPath && (
            <>
              <button type="button" role="menuitem" onClick={() => performAction('rename')}>Rename / move</button>
              <button className="danger" type="button" role="menuitem" onClick={() => performAction('delete')}>Delete</button>
            </>
          )}
        </div>
      )}
    </>
  );
}
