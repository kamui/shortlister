import { render } from 'solid-js/web';
import { App } from './App';
import { connectToPage } from './frame';
import './style.css';

if (window.parent !== window) connectToPage(window.parent);
render(() => <App />, document.body);
