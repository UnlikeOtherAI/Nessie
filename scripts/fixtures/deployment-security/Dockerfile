FROM node:22-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssh-client openssh-server rsync util-linux openssl python3 \
    && rm -rf /var/lib/apt/lists/* && mkdir -p /run/sshd \
    && passwd -d root
# Only the isolated fixture account is unlocked. Its sshd disables password
# authentication, listens on loopback, and the run has no external network.
WORKDIR /work
COPY scripts ./scripts
COPY infrastructure/compose ./infrastructure/compose
COPY .github/workflows/deploy.yml ./.github/workflows/deploy.yml
CMD ["node", "--test", "scripts/deployment-transaction.test.mjs", "scripts/deployment-ssh.test.mjs", "scripts/credential-authority-cutover.test.mjs", "scripts/github-board-credentials.test.mjs", "scripts/deployment-secret-conversions.test.mjs"]
