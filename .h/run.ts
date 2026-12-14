import { listAccounts, listGroupAccounts } from './src/data'
const a = await listAccounts()
console.log(a.map((x) => [x.name, x.client_id, x.group_id]))
console.log(listGroupAccounts(a).map((g) => [g.id, g.client_name]))
