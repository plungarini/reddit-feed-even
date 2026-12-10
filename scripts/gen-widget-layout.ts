import { readFileSync, writeFileSync } from 'node:fs';
import { buildWidgetFixture } from '../server/features/widget-fixture';
import { WIDGET_LAYOUT } from '../server/features/widget-layout';

const file = (name: string) => new URL(`../public/widget/${name}`, import.meta.url);
/** CRLF, like the other files of the folder. */
const write = (name: string, value: unknown) => {
	writeFileSync(file(name), `${JSON.stringify(value, null, '\t')}\n`.replace(/\n/g, '\r\n'));
	console.log(`wrote public/widget/${name}`);
};

write('layout.json', WIDGET_LAYOUT);
write('fixture.json', buildWidgetFixture(JSON.parse(readFileSync(file('manifest.json'), 'utf8')).defaultData.config));
