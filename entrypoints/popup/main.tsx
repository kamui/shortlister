import { render } from 'solid-js/web';
import { t } from '../../lib/i18n';
import { App } from './App';
import { connectToPage } from './frame';
import './style.css';

document.documentElement.lang = t('locale_lang');
document.documentElement.dir = t('locale_dir');
if (window.parent !== window) connectToPage(window.parent);
render(() => <App />, document.body);
