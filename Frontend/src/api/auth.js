
import { apiRequest } from './client.js';

export function register(data) {
  return apiRequest('/auth/register', {
    method: 'POST',
    body: data,
  });
}

export function login(credentials) {
  return apiRequest('/auth/login', {
    method: 'POST',
    body: credentials,
  });
}

export function getCurrentUser() {
  return apiRequest('/auth/me', {
    method: 'GET',
    requiresAuth: true,
  });
}

export function logout() {
  return apiRequest('/auth/logout', {
    method: 'POST',
    requiresAuth: true,
  });
}
