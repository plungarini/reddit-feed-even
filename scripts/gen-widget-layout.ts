import { writeFileSync } from 'node:fs';
import { WIDGET_LAYOUT } from '../server/features/widget-layout';

writeFileSync(new URL('../public/widget/layout.json', import.meta.url), `${JSON.stringify(WIDGET_LAYOUT, null, '\t')}\n`);
console.log('wrote public/widget/layout.json');
