const signIn = document.querySelector('#sign-in');
const signInForm = document.querySelector('#sign-in-form');
const tokenInput = document.querySelector('#token');
const signInError = document.querySelector('#sign-in-error');
const profile = document.querySelector('#profile');
const workspace = document.querySelector('#workspace');
const runInput = document.querySelector('#run-id');
const activeRunLabel = document.querySelector('#active-run');
const taskError = document.querySelector('#task-error');
const summary = document.querySelector('#task-summary');
const taskList = document.querySelector('#task-list');
const taskTemplate = document.querySelector('#task-template');
const empty = document.querySelector('#empty');

let token = '';
let activeRun = 'manual';
let busy = false;

async function api(path, { method = 'GET', body, authorization = token } = {}) {
  const headers = { Authorization: `Bearer ${authorization}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method, headers, body: JSON.stringify(body) });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function showError(element, message = '') {
  element.textContent = message;
  element.hidden = !message;
}

async function perform(action, errorOutput = taskError) {
  if (busy) return;
  busy = true;
  showError(errorOutput);
  for (const control of document.querySelectorAll('button, input')) control.disabled = true;
  try {
    return await action();
  } catch (error) {
    if (error.status === 401 && token) {
      signOut();
      showError(signInError, error.message);
    } else {
      showError(errorOutput, error.status ? error.message : 'Не удалось связаться с приложением. Повторите попытку.');
    }
  } finally {
    for (const control of document.querySelectorAll('button, input')) control.disabled = false;
    busy = false;
    if (!signIn.hidden) tokenInput.focus();
  }
}

function signOut() {
  token = '';
  taskList.replaceChildren();
  empty.hidden = true;
  summary.hidden = true;
  document.querySelector('#add-form').reset();
  showError(taskError);
  showError(signInError);
  workspace.hidden = true;
  profile.hidden = true;
  signIn.hidden = false;
  tokenInput.focus();
}

function updateSummary() {
  const total = taskList.children.length;
  const completed = taskList.querySelectorAll('.done:checked').length;
  summary.textContent = `Выполнено ${completed} из ${total}`;
  summary.hidden = total === 0;
  empty.hidden = total !== 0;
}

function createTaskRow(task) {
  const row = taskTemplate.content.firstElementChild.cloneNode(true);
  const checkbox = row.querySelector('.done');
  const title = row.querySelector('.task-title');
  const edit = row.querySelector('.edit');
  const remove = row.querySelector('.delete');
  const editForm = row.querySelector('.edit-form');
  const editTitle = editForm.elements.title;
  const path = `api/tasks/${task.id}/`;

  function showTask(record) {
    task = record;
    checkbox.checked = task.done;
    title.textContent = task.title;
    edit.setAttribute('aria-label', `Переименовать: ${task.title}`);
    remove.setAttribute('aria-label', `Удалить: ${task.title}`);
  }

  showTask(task);
  checkbox.addEventListener('change', async () => {
    const done = checkbox.checked;
    await perform(async () => {
      showTask(await api(path, { method: 'PATCH', body: { done } }));
      updateSummary();
    });
    checkbox.checked = task.done;
    checkbox.focus();
  });
  edit.addEventListener('click', () => {
    editForm.hidden = false;
    editTitle.value = task.title;
    editTitle.select();
  });
  editForm.querySelector('.cancel').addEventListener('click', () => {
    editForm.hidden = true;
    edit.focus();
  });
  editForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await perform(async () => {
      showTask(await api(path, { method: 'PATCH', body: { title: editTitle.value } }));
      editForm.hidden = true;
    });
    (editForm.hidden ? edit : editTitle).focus();
  });
  remove.addEventListener('click', async () => {
    const nextTask = row.nextElementSibling ?? row.previousElementSibling;
    await perform(async () => {
      await api(path, { method: 'DELETE' });
      row.remove();
      updateSummary();
    });
    if (row.isConnected) remove.focus();
    else (nextTask?.querySelector('.delete') ?? document.querySelector('#new-title')).focus();
  });
  return row;
}

async function loadTasks(runId) {
  const tasks = await api(`api/tasks/?${new URLSearchParams({ runId })}`);
  activeRun = runId;
  activeRunLabel.textContent = runId;
  taskList.replaceChildren(...tasks.map(createTaskRow));
  updateSummary();
}

signInForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  await perform(async () => {
    const credential = tokenInput.value.trim();
    if (!/^[\x21-\x7e]+$/.test(credential)) {
      showError(signInError, 'Проверьте токен. Допустимы латинские буквы, цифры и знаки без пробелов.');
      return;
    }
    const author = await api('api/author/', { authorization: credential });
    token = credential;
    signInForm.reset();
    document.querySelector('#author-name').textContent = author.fullName;
    document.querySelector('#author-login').textContent = author.login;
    signIn.hidden = true;
    workspace.hidden = false;
    profile.hidden = false;
    activeRun = 'manual';
    activeRunLabel.textContent = activeRun;
    runInput.value = activeRun;
    document.querySelector('#tasks-title').focus();
  }, signInError);
  if (token) await perform(() => loadTasks(activeRun));
  else tokenInput.focus();
});

document.querySelector('#sign-out').addEventListener('click', signOut);
document.querySelector('#run-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  await perform(() => loadTasks(runInput.value));
  runInput.focus();
});

const refreshButton = document.querySelector('#refresh');
refreshButton.addEventListener('click', async () => {
  await perform(() => loadTasks(activeRun));
  refreshButton.focus();
});

const addForm = document.querySelector('#add-form');
const newTitle = document.querySelector('#new-title');
addForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  await perform(async () => {
    const task = await api('api/tasks/', { method: 'POST', body: { title: newTitle.value, runId: activeRun } });
    taskList.append(createTaskRow(task));
    updateSummary();
    addForm.reset();
  });
  newTitle.focus();
});
