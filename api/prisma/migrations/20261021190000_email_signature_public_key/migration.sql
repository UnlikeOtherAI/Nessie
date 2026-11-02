-- A signature picture's public copy in the object store, when the deployment publishes them.
ALTER TABLE "email_signature_images" ADD COLUMN "public_key" TEXT;
