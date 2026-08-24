import { mount } from 'svelte';

import './app.css';
import Login from './routes/Login.svelte';

mount(Login, { target: document.getElementById('login')! });
