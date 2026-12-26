import { createRoot } from 'react-dom/client';
import { Chat } from './Chat';
import { Console } from './Console';
import './styles.css';

const token = /^\/chat\/([\w-]+)/.exec(location.pathname)?.[1];
createRoot(document.getElementById('root')!).render(token ? <Chat token={token} /> : <Console />);
