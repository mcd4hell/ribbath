import { compile } from '../src/compiler/index.js';
const js = compile('<script>let acik=true;</script>{#if acik}<p id="t" transition:fade={{duration:200}}>m</p>{/if}').js;
console.log(js);
