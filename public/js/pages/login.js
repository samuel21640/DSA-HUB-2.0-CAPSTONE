import { login, signup } from '../api.js';
import { setToken } from '../session.js';

const statusMessage = document.querySelector('#status');
const loginForm = document.querySelector('#login-form');
const signupForm = document.querySelector('#signup-form');

function showStatus(message, kind = 'info') {
  statusMessage.textContent = message;
  statusMessage.className = `notice${kind === 'error' ? ' notice-error' : ''}`;
  statusMessage.hidden = message === '';
}

function formValues(form) {
  return Object.fromEntries(new FormData(form));
}

function destination(role) {
  if (role === 'organizer') return './organizer.html';
  if (role === 'staff') return './checkin.html';
  return './tickets.html';
}

async function authenticate(form, operation, label) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showStatus(`${label}…`);
  try {
    const result = await operation(formValues(form));
    setToken(result.token);
    window.location.assign(destination(result.user.role));
  } catch (error) {
    showStatus(error.message || 'The request could not be completed.', 'error');
  } finally {
    button.disabled = false;
  }
}

loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  authenticate(loginForm, login, 'Logging in');
});
signupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  authenticate(signupForm, signup, 'Creating account');
});
