import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addPrivacyPolicy, stripHighEntropyUAHeaders, isHighEntropyUAHeader, minimizeReferrer, capDefaultReferrerPolicy } from '../src/main/privacy-policy'
test('privacy policy preserves site permissions, CSP, and cookies while appending denials',()=>{
 const headers={'Permissions-Policy':['camera=(), fullscreen=*'],'Content-Security-Policy':["default-src 'self'"],'Set-Cookie':['session=synthetic'],'permissions-policy':['microphone=()']}
 const out=addPrivacyPolicy(headers,true)
 assert.deepEqual(out['Content-Security-Policy'],headers['Content-Security-Policy'])
 assert.deepEqual(out['Set-Cookie'],headers['Set-Cookie'])
 const policies=Object.keys(out).filter(k=>k.toLowerCase()==='permissions-policy').flatMap(k=>Array.isArray(out[k])?out[k]:[out[k]])
 assert.ok(policies.join(',').includes('camera=()'))
 assert.ok(policies.join(',').includes('microphone=()'))
 assert.ok(policies.join(',').includes('compute-pressure=()'))
 assert.ok(policies.join(',').includes('ch-ua-high-entropy-values=()'))
 assert.equal(addPrivacyPolicy({},false)['Permissions-Policy'].toString().includes('ch-ua-high-entropy-values=()'),false)
})
test('privacy mode drops high-entropy UA hints without changing unrelated or basic headers',()=>{
 const headers={'Sec-CH-UA':'native','sec-ch-ua-platform':'common','Sec-CH-UA-Platform-Version':'unnecessary','SEC-CH-UA-ARCH':'unnecessary','Accept-Language':'en','Cookie':'synthetic'}
 stripHighEntropyUAHeaders(headers)
 assert.deepEqual(headers,{'Sec-CH-UA':'native','sec-ch-ua-platform':'common','Accept-Language':'en','Cookie':'synthetic'})
 assert.equal(isHighEntropyUAHeader('Sec-CH-UA-Model'),true)
 assert.equal(isHighEntropyUAHeader('Sec-CH-UA'),false)
})


test('referrer minimization caps cross-origin disclosure and preserves stricter site policy',()=>{
 const same={Referer:'https://site.test/private?token=synthetic',Cookie:'synthetic'}
 minimizeReferrer(same,'https://site.test/next')
 assert.deepEqual(same,{Referer:'https://site.test/private?token=synthetic',Cookie:'synthetic'})
 const cross={referer:'https://site.test/private?token=synthetic'}
 minimizeReferrer(cross,'https://other.test/next')
 assert.deepEqual(cross,{referer:'https://site.test/'})
 const downgrade={Referer:'https://site.test/private'}
 minimizeReferrer(downgrade,'http://site.test/next')
 assert.deepEqual(downgrade,{})
 const absent={Origin:'https://site.test'}
 minimizeReferrer(absent,'https://other.test/next')
 assert.deepEqual(absent,{Origin:'https://site.test'})
 const malformed={Referer:'not a URL'}
 minimizeReferrer(malformed,'https://other.test/')
 assert.deepEqual(malformed,{})
 const duplicated={Referer:'https://site.test/private',referer:'https://site.test/private'}
 minimizeReferrer(duplicated,'https://other.test/')
 assert.deepEqual(duplicated,{})
 const credentials={Referer:'https://synthetic:dummy@site.test/private#hash'}
 minimizeReferrer(credentials,'https://site.test/next')
 assert.deepEqual(credentials,{Referer:'https://site.test/private'})
})
test('document referrer policy never weakens a site default',()=>{
 assert.deepEqual(capDefaultReferrerPolicy({'Referrer-Policy':['no-referrer']}),{'Referrer-Policy':['no-referrer']})
 assert.deepEqual(capDefaultReferrerPolicy({'referrer-policy':['no-referrer, unsafe-url']}),{'Referrer-Policy':['strict-origin-when-cross-origin']})
 assert.deepEqual(capDefaultReferrerPolicy({'referrer-policy':['origin']}),{'Referrer-Policy':['strict-origin']})
 assert.deepEqual(capDefaultReferrerPolicy({'Referrer-Policy':['unsafe-url, same-origin']}),{'Referrer-Policy':['unsafe-url, same-origin']})
 assert.deepEqual(capDefaultReferrerPolicy({}),{'Referrer-Policy':['strict-origin-when-cross-origin']})
})
test('malformed structured field syntax cannot remove mandatory restrictions',()=>{
 for(const value of ['camera = ()','camera=(); report-to = "x"','camera=(\tself)','camera=("https://é.test")']){
   const policies=addPrivacyPolicy({'Permissions-Policy':[value]},true)['Permissions-Policy'].toString()
   assert.ok(policies.includes('camera=()'))
   assert.ok(policies.includes('ch-ua-high-entropy-values=()'))
   assert.ok(policies.includes('compute-pressure=()'))
   assert.ok(!policies.includes(value))
 }
 const policy=addPrivacyPolicy({'Permissions-Policy':['compute-pressure=*, camera=(), ch-ua-high-entropy-values=*']},true)['Permissions-Policy'].toString()
 assert.equal((policy.match(/compute-pressure=/g)||[]).length,1)
 assert.ok(policy.includes('compute-pressure=()'))
 assert.ok(policy.includes('camera=()'))
})
test('valid ASCII policy allowlist and reporting member survive mandatory merging',()=>{
 const configured='camera=(self "https://trusted.example");report-to="reports", fullscreen=*'
 const merged=addPrivacyPolicy({'Permissions-Policy':[configured]},true)['Permissions-Policy'].toString()
 // Preserve valid site-specific restrictions, rather than silently relaxing or denying them.
 assert.ok(merged.includes('camera=(self "https://trusted.example");report-to="reports"'))
 assert.ok(merged.includes('fullscreen=*'))
 assert.ok(merged.includes('compute-pressure=()'))
})