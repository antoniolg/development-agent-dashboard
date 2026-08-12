import createElement from '/vendor/lucide/createElement.mjs';
import BriefcaseBusiness from '/vendor/lucide/icons/briefcase-business.mjs';
import ExternalLink from '/vendor/lucide/icons/external-link.mjs';
import Feather from '/vendor/lucide/icons/feather.mjs';
import FileText from '/vendor/lucide/icons/file-text.mjs';
import Globe2 from '/vendor/lucide/icons/globe-2.mjs';
import GraduationCap from '/vendor/lucide/icons/graduation-cap.mjs';
import Palette from '/vendor/lucide/icons/palette.mjs';
import RefreshCw from '/vendor/lucide/icons/refresh-cw.mjs';
import SquareTerminal from '/vendor/lucide/icons/square-terminal.mjs';
import Trash2 from '/vendor/lucide/icons/trash-2.mjs';

const GLOBAL_ID = 'global';
const iconNodes = {
  'briefcase-business': BriefcaseBusiness,
  feather: Feather,
  palette: Palette,
  'graduation-cap': GraduationCap,
  'square-terminal': SquareTerminal,
};

const state = {
  inventory: null,
  selectedId: GLOBAL_ID,
};

const elements = {
  contextBar: document.querySelector('#context-bar'),
  tabs: document.querySelector('#tabs'),
  viewer: document.querySelector('#viewer'),
};

function sourceUrl(sourceId) {
  return `/view/${encodeURIComponent(sourceId)}`;
}

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function icon(iconNode, className = 'icon') {
  return createElement(iconNode, {
    'aria-hidden': 'true',
    class: className,
    height: 20,
    width: 20,
  }).outerHTML;
}

function teamId(team) {
  return team.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

function currentSelection() {
  if (state.selectedId === GLOBAL_ID) {
    return {
      color: '#8d9baa',
      icon: Globe2,
      id: GLOBAL_ID,
      name: 'Global',
      path: '~/.codex',
      agents: state.inventory.applicableAgents[0] || null,
      skills: state.inventory.globalSkills,
    };
  }

  const team = state.inventory.teams.find((candidate) => teamId(candidate) === state.selectedId);
  if (!team) return null;
  return { ...team, id: teamId(team), icon: iconNodes[team.icon] || FileText };
}

function renderTabs() {
  const tabs = [
    { id: GLOBAL_ID, name: 'Global', color: '#8d9baa', icon: Globe2 },
    ...state.inventory.teams.map((team) => ({
      ...team,
      id: teamId(team),
      icon: iconNodes[team.icon] || FileText,
    })),
  ];

  elements.tabs.innerHTML = tabs.map((tab) => {
    const selected = tab.id === state.selectedId;
    return `
      <button
        class="tab${selected ? ' is-active' : ''}"
        id="tab-${escapeHtml(tab.id)}"
        role="tab"
        type="button"
        aria-controls="viewer"
        aria-selected="${selected}"
        data-team-id="${escapeHtml(tab.id)}"
        style="--team-color:${escapeHtml(tab.color)}"
      >
        ${icon(tab.icon, 'tab-icon')}
        <span>${escapeHtml(tab.name)}</span>
      </button>
    `;
  }).join('');
}

function renderContextBar(selection) {
  const manifestUrl = sourceUrl(state.inventory.manifest.sourceId);
  const availability = selection.id === GLOBAL_ID || selection.available;
  const path = selection.displayPath || selection.path || selection.contextPath;

  elements.contextBar.innerHTML = `
    <div class="context-identity">
      <span class="context-icon" style="--team-color:${escapeHtml(selection.color)}">
        ${icon(selection.icon)}
      </span>
      <strong>${escapeHtml(selection.name)}</strong>
      <code>${escapeHtml(path)}</code>
      ${availability ? '' : `<span class="warning">${escapeHtml(selection.warning)}</span>`}
    </div>
    <div class="context-actions">
      <a href="${manifestUrl}">Open manifest ${icon(ExternalLink, 'inline-icon')}</a>
      <button id="refresh" class="icon-button" type="button" aria-label="Reload files" title="Reload files">
        ${icon(RefreshCw)}
      </button>
    </div>
  `;

  document.querySelector('#refresh').addEventListener('click', loadInventory);
}

function renderAgents(agent, isGlobal) {
  if (!agent) {
    const message = isGlobal
      ? 'No global AGENTS.md exists.'
      : 'No AGENTS.md exists directly in this scope.';
    return `<p class="empty">${message}</p>`;
  }

  return `
    <div class="pane-heading">
      <div>
        <h2>AGENTS.md</h2>
        <code>${escapeHtml(agent.relativePath)}</code>
      </div>
      <div class="agent-actions">
        <button id="edit-agent" class="text-button" type="button">Edit</button>
        <a href="${sourceUrl(agent.sourceId)}">Open source ${icon(ExternalLink, 'inline-icon')}</a>
      </div>
    </div>
    <div id="agents-editor" class="agents-editor" hidden>
      <label class="sr-only" for="agents-content">Contenido de AGENTS.md</label>
      <textarea id="agents-content" spellcheck="false">${escapeHtml(agent.content)}</textarea>
      <div class="editor-footer">
        <span id="editor-status" role="status" aria-live="polite"></span>
        <div>
          <button id="cancel-agent" class="text-button" type="button">Cancel</button>
          <button id="save-agent" class="save-button" type="button">Save changes</button>
        </div>
      </div>
    </div>
    <pre class="document">${escapeHtml(agent.content)}</pre>
  `;
}

function bindAgentEditor(agent) {
  if (!agent) return;
  const editButton = document.querySelector('#edit-agent');
  const cancelButton = document.querySelector('#cancel-agent');
  const saveButton = document.querySelector('#save-agent');
  const editor = document.querySelector('#agents-editor');
  const textarea = document.querySelector('#agents-content');
  const documentView = document.querySelector('.document');
  const status = document.querySelector('#editor-status');

  function setEditing(editing) {
    editor.hidden = !editing;
    documentView.hidden = editing;
    editButton.textContent = editing ? 'Editing' : 'Edit';
    editButton.disabled = editing;
    if (editing) textarea.focus();
  }

  editButton.addEventListener('click', () => setEditing(true));
  cancelButton.addEventListener('click', () => {
    textarea.value = agent.content;
    status.textContent = '';
    setEditing(false);
  });
  saveButton.addEventListener('click', async () => {
    saveButton.disabled = true;
    cancelButton.disabled = true;
    status.className = '';
    status.textContent = 'Saving…';
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agent.sourceId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: textarea.value, expectedVersion: agent.version }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      status.textContent = result.changed ? 'Saved.' : 'No changes.';
      await loadInventory();
    } catch (error) {
      status.className = 'editor-error';
      status.textContent = error.message;
      saveButton.disabled = false;
      cancelButton.disabled = false;
    }
  });
}

function renderSkills(skills) {
  if (!skills.length) return '<p class="empty">No skills exist directly in this scope.</p>';

  return `<div class="skill-list">${skills.map((skill) => `
    <div class="skill-row">
      <a class="skill-link" href="${sourceUrl(skill.sourceId)}">
        <span class="skill-file-icon">${icon(FileText)}</span>
        <span class="skill-copy">
          <strong>${escapeHtml(skill.name)}</strong>
          ${skill.description ? `<span>${escapeHtml(skill.description)}</span>` : ''}
          <code>${escapeHtml(skill.relativePath)}</code>
        </span>
        ${icon(ExternalLink, 'open-icon')}
      </a>
      <button
        class="delete-skill"
        type="button"
        data-source-id="${escapeHtml(skill.sourceId)}"
        data-skill-name="${escapeHtml(skill.name)}"
        aria-label="Delete ${escapeHtml(skill.name)}"
        title="${skill.deletable ? 'Move this skill to Trash' : 'System skills are protected'}"
        ${skill.deletable ? '' : 'disabled'}
      >${icon(Trash2)}</button>
    </div>
  `).join('')}</div>`;
}

function renderSkillInstaller(selection) {
  if (selection.id !== GLOBAL_ID && !selection.available) return '';
  const destination = selection.id === GLOBAL_ID
    ? '~/.codex/skills and ~/.agents/skills'
    : `${selection.displayPath || selection.contextPath}/.agents/skills`;
  return `
    <form id="skill-installer" class="skill-installer" hidden>
      <label for="skill-url">GitHub URL for the skill folder</label>
      <div class="install-fields">
        <input
          id="skill-url"
          name="url"
          type="url"
          required
          autocomplete="off"
          spellcheck="false"
          placeholder="https://github.com/owner/repo/tree/main/path/to/skill"
        >
        <button id="submit-skill" class="save-button" type="submit">Install</button>
        <button id="cancel-skill" class="text-button" type="button">Cancel</button>
      </div>
      <div class="install-meta">
        <code>${escapeHtml(destination)}</code>
        <span id="install-status" role="status" aria-live="polite"></span>
      </div>
    </form>
  `;
}

function bindSkillInstaller(selection) {
  const showButton = document.querySelector('#show-skill-installer');
  const form = document.querySelector('#skill-installer');
  if (!showButton || !form) return;
  const input = document.querySelector('#skill-url');
  const submitButton = document.querySelector('#submit-skill');
  const cancelButton = document.querySelector('#cancel-skill');
  const status = document.querySelector('#install-status');

  function setVisible(visible) {
    form.hidden = !visible;
    showButton.hidden = visible;
    if (visible) input.focus();
  }

  showButton.addEventListener('click', () => setVisible(true));
  cancelButton.addEventListener('click', () => {
    form.reset();
    status.textContent = '';
    status.className = '';
    setVisible(false);
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submitButton.disabled = true;
    cancelButton.disabled = true;
    status.className = '';
    status.textContent = 'Installing…';
    try {
      const response = await fetch('/api/skills/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: input.value.trim(),
          scope: selection.id === GLOBAL_ID ? GLOBAL_ID : selection.codexProjectId,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      status.textContent = `${result.name} installed. It will be available on your next Codex turn.`;
      await loadInventory();
    } catch (error) {
      status.className = 'install-error';
      status.textContent = error.message;
      submitButton.disabled = false;
      cancelButton.disabled = false;
    }
  });
}

function bindSkillDeletion() {
  for (const button of document.querySelectorAll('.delete-skill:not(:disabled)')) {
    button.addEventListener('click', async () => {
      const name = button.dataset.skillName;
      if (!window.confirm(`Move “${name}” to Trash?\n\nYou can recover it from the macOS Trash.`)) return;

      button.disabled = true;
      button.classList.add('is-busy');
      try {
        const response = await fetch(`/api/skills/${encodeURIComponent(button.dataset.sourceId)}`, { method: 'DELETE' });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        await loadInventory();
      } catch (error) {
        button.disabled = false;
        button.classList.remove('is-busy');
        window.alert(`Could not delete “${name}”: ${error.message}`);
      }
    });
  }
}

function renderSelection() {
  const selection = currentSelection();
  if (!selection) {
    state.selectedId = GLOBAL_ID;
    return renderSelection();
  }

  document.documentElement.style.setProperty('--active-color', selection.color);
  renderTabs();
  renderContextBar(selection);
  const isGlobal = selection.id === GLOBAL_ID;
  elements.viewer.style.setProperty('--team-color', selection.color);
  elements.viewer.innerHTML = `
    <section class="pane agents-pane" aria-labelledby="agents-title">
      <span id="agents-title" class="sr-only">AGENTS configuration</span>
      ${renderAgents(selection.agents, isGlobal)}
    </section>
    <section class="pane skills-pane" aria-labelledby="skills-title">
      <div class="pane-heading">
        <div>
          <h2 id="skills-title">Skills</h2>
          <span class="count">${selection.skills.length}</span>
        </div>
        ${isGlobal || selection.available ? '<button id="show-skill-installer" class="text-button" type="button">Install from GitHub</button>' : ''}
      </div>
      ${renderSkillInstaller(selection)}
      ${renderSkills(selection.skills)}
    </section>
  `;
  bindAgentEditor(selection.agents);
  bindSkillInstaller(selection);
  bindSkillDeletion();
}

function selectionFromHash() {
  const requested = decodeURIComponent(window.location.hash.slice(1));
  const validIds = new Set([GLOBAL_ID, ...state.inventory.teams.map(teamId)]);
  return validIds.has(requested) ? requested : GLOBAL_ID;
}

async function loadInventory() {
  elements.viewer.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch('/api/inventory', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.inventory = await response.json();
    state.selectedId = selectionFromHash();
    renderSelection();
  } catch (error) {
    elements.contextBar.innerHTML = '';
    elements.viewer.innerHTML = `<p class="error">Could not load the inventory: ${escapeHtml(error.message)}</p>`;
  } finally {
    elements.viewer.removeAttribute('aria-busy');
  }
}

elements.tabs.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-team-id]');
  if (!tab) return;
  window.location.hash = tab.dataset.teamId;
});

window.addEventListener('hashchange', () => {
  if (!state.inventory) return;
  state.selectedId = selectionFromHash();
  renderSelection();
});

loadInventory();
