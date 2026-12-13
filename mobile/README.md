# Museolens mobile (Expo SDK 54)

The native app now opens with email-only visitor registration, public catalog browsing, and separate institutional email/password sign-in. Visitor credentials are stored using Expo SecureStore; native visitors call the AWS HTTPS API directly. The existing native stewardship interface saves photos, objects, inspections, findings, movements and corrective actions to the same visitor collection API as the website. The local legacy database is retained but is not imported automatically. Visitor mode uses one personal collection per device-bound workspace. Fictional training institutions open the web training experience; native sample workflows are not yet ported. Unverified email does not permit cross-device access. Export before ending access. Institutional field queues are scoped to the authenticated email; admin counts are available; full institutional management opens the web dashboard. The native vision path accepts JPEG and converts saved PNG/WebP for inference without changing original evidence checksums.

```bash
cd mobile
npm install
npm test
npx expo export --platform android
npx expo export --platform ios
```

Install a new native development build after adding SecureStore. Live AWS must run the visitor collection backend before device testing. Verify both iOS and Android, including registration, restart, persisted photos, wrong passwords, logout, camera capture and real ONNX inference. The unit tests use mocked requests; builds do not prove device behavior. No app store release is implied.
