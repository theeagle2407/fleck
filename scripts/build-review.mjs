import { copyFile, cp, lstat, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const output=await mkdtemp(join(tmpdir(),'fleck-review-'));
const extensions=new Set(['.html','.css','.js','.png','.webp','.woff2','.txt']);
await cp(join(root,'public'),join(output,'public'),{
  recursive:true,
  filter:async path=>{
    const entry=await lstat(path);
    return entry.isDirectory() || (entry.isFile() && extensions.has(extname(path)) &&
      basename(path)!=='gateway-proof.html');
  }
});
await Promise.all(['lib','api'].map(folder=>mkdir(join(output,folder))));
for(const name of ['domain.mjs','gateway.mjs','receipt.mjs','review-api.mjs']) {
  await copyFile(join(root,'lib',name),join(output,'lib',name));
}
await writeFile(join(output,'api','index.mjs'),"export {default} from '../lib/review-api.mjs';\n");
await writeFile(join(output,'package.json'),JSON.stringify({name:'fleck-review',private:true,type:'module',engines:{node:'22.x'}},null,2)+'\n');
await writeFile(join(output,'vercel.json'),JSON.stringify({
  framework:null,outputDirectory:'public',
  rewrites:[
    ...['session','catalog','community','receipt'].map(view=>({source:'/api/'+view,destination:'/api/index?view='+view})),
    {source:'/api/price/:asset',destination:'/api/index?view=price&asset=:asset'}
  ],
  headers:[{source:'/(.*)',headers:[
    {key:'Referrer-Policy',value:'no-referrer'},
    {key:'X-Content-Type-Options',value:'nosniff'},
    {key:'Content-Security-Policy',value:"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; form-action 'self'; base-uri 'none'"}
  ]}]
},null,2)+'\n');
console.log(output);
