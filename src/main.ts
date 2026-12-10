import 'katex/dist/katex.min.css';
import './ui/styles/tokens.css';
import './ui/styles/layout.css';
import './ui/styles/print.css';

import { OhmniaLabApp } from './ui/app.ts';

const root = document.getElementById('app');
if (root) {
  const app = new OhmniaLabApp(root);
  void app.start();
}
