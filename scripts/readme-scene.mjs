/**
 * DEVELOPMENT TOOL: fills a development office for the README's pictures: three employees who settle a ticket between
 * them, and a client on the Rent portal. Everybody is invented.
 *
 *   node scripts/dev-office.ts --port 4757 --review both --lines scripts/readme-lines.mjs > dev.log
 *   node scripts/readme-scene.mjs "<the url it printed>"      # prints the client's name and password for /rent
 */
const url = new URL(process.argv[2]);
const owner = url.searchParams.get('token');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, path, body, token = owner) => {
  const r = await fetch(url.origin + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  if (r.status >= 400) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};
const api = (method, path, body) => call(method, `/api${path}`, body);

const project = (await api('GET', '/state')).projects.find((p) => p.name === 'Customer Platform');
const hostId = (await api('GET', '/state')).employees.find((e) => e.name === 'Alex').hostId;
const id = {};
for (const [name, roleKey] of [['Kira', 'backend'], ['Luka', 'frontend'], ['Nina', 'qa'], ['Iris', 'frontend'], ['Theo', 'backend']]) {
  id[name] = (await api('POST', '/employees', { name, roleKey, projectId: project.id, hostId, autonomy: 'auto' })).id;
  await api('POST', `/employees/${id[name]}/start`, {});
}
await sleep(6000);
await api('POST', '/tasks', { projectId: project.id, title: 'Take card payments at checkout', assigneeId: id.Kira, priority: 'high', description: 'Customers pay by card on the checkout page. Kira owns the endpoint, Luka the form.', acceptance: 'A paid order is marked paid once, also when Pay is pressed twice. A declined card says why.' });

await api('POST', '/sharing', { address: 'https://office.example.test' });
const client = { name: 'Ana Reyes', password: 'harbor-at-dawn' };
const { link } = await api('POST', '/rent/clients', { name: client.name, company: 'Harbor Coffee', employeeIds: [id.Iris, id.Theo] });
const { token } = await call('POST', '/rent/join', { code: link.split('/r/')[1], password: client.password });
const write = (who, text) => call('POST', `/rent/api/chats/${id[who]}`, { text }, token);
await write('Theo', 'Can we list allergens next to each dish?');
await write('Iris', 'Hi Iris, the menu page is slow on phones. Can you take a look?');
await sleep(14_000);
await write('Iris', 'That was quick. Yes, put it live, please.');
await sleep(50_000);
await api('POST', `/employees/${id.Kira}/message`, { body: 'Where are we with checkout?' });
await sleep(15_000);
console.log(JSON.stringify(client));
