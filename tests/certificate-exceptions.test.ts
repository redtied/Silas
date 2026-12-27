import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CertificateExceptions, certificateDigest, hostForException, eligibleCertificateException } from '../src/main/cert-exceptions'
const a='a'.repeat(64), b='b'.repeat(64), err='ERR_CERT_AUTHORITY_INVALID'

test('TLS approval binds profile, HTTPS endpoint, exact certificate, exact error',()=>{
  const ex=new CertificateExceptions()
  const endpoint=hostForException('https://Example.test:8443/path')
  assert.equal(endpoint,'example.test:8443')
  assert.equal(ex.has(1,endpoint,a,err),false)
  assert.equal(ex.allow(1,endpoint,a,'net::'+err),true)
  assert.equal(ex.has(1,endpoint,a,err),true)
  assert.equal(ex.has(2,endpoint,a,err),false)
  assert.equal(ex.has(1,'example.test:9443',a,err),false)
  assert.equal(ex.has(1,endpoint,b,err),false)
  assert.equal(ex.has(1,endpoint,a,'ERR_CERT_DATE_INVALID'),false)
  ex.forgetProfile(1)
  assert.equal(ex.has(1,endpoint,a,err),false)
  assert.equal(hostForException('http://example.test/'),'')
})
test('fatal and unknown errors and missing certificate data cannot receive an exception',()=>{
  const ex=new CertificateExceptions()
  for (const error of ['ERR_CERT_REVOKED','ERR_CERT_INVALID','ERR_CERT_WEAK_SIGNATURE_ALGORITHM','ERR_CERTIFICATE_TRANSPARENCY_REQUIRED','other']) {
    assert.equal(eligibleCertificateException(error,a),false)
    assert.equal(ex.allow(1,'example.test',a,error),false)
    assert.equal(ex.has(1,'example.test',a,error),false)
  }
  assert.equal(certificateDigest('invalid PEM'),'')
  assert.equal(ex.allow(1,'example.test','',err),false)
  assert.equal(ex.allow(0,'example.test',a,err),false)
})
