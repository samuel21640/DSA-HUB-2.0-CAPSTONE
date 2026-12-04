import { checkInTicket, getMe, listEvents } from '../api.js';

const statusMessage = document.querySelector('#status');
const checkinForm = document.querySelector('#checkin-form');
const eventSelect = document.querySelector('#event-id');

function showStatus(message, kind = 'info') {
  statusMessage.textContent = message;
  statusMessage.className = `notice${kind === 'error' ? ' notice-error' : kind === 'success' ? ' notice-success' : ''}`;
  statusMessage.hidden = message === '';
}

function displayTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'an unknown time' : date.toLocaleString();
}

checkinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = checkinForm.querySelector('button[type="submit"]');
  const values = new FormData(checkinForm);
  button.disabled = true;
  showStatus('Checking ticket…');
  try {
    const result = await checkInTicket(values.get('code').trim(), values.get('eventId').trim());
    showStatus(`Admit guest. Checked in at ${displayTime(result.checkedInAt)}.`, 'success');
    checkinForm.reset();
  } catch (error) {
    if (error.code === 'DUPLICATE_CHECKIN') {
      showStatus(`This ticket was already used at ${displayTime(error.error.firstUsedAt)}.`, 'error');
    } else {
      showStatus(error.message || 'The ticket could not be checked in.', 'error');
    }
  } finally {
    button.disabled = false;
  }
});

async function initialize() {
  showStatus('Verifying staff access…');
  try {
    const user = await getMe();
    if (user.role !== 'staff') {
      showStatus('Only staff accounts can check in tickets.', 'error');
      return;
    }
    const events = await listEvents();
    if (events.length === 0) {
      showStatus('There are no published events to check in.', 'error');
      return;
    }
    for (const event of events) {
      const option = document.createElement('option');
      option.value = event.id;
      option.textContent = `${event.title} · ${event.city}`;
      eventSelect.append(option);
    }
    checkinForm.hidden = false;
    showStatus('');
  } catch (error) {
    showStatus(error.message || 'Sign in with a staff account to check in tickets.', 'error');
  }
}

initialize();
