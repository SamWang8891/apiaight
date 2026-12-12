# An OpenSSH server for the dev stack's SSH tunnel tests (dev/compose.yaml). Its keys and the
# password are public test values committed to the repository: never use them anywhere real.
FROM alpine:3.24.4
RUN apk add --no-cache openssh-server \
 && adduser -D apiaight \
 && echo 'apiaight:apiaight-dev-ssh-password' | chpasswd \
 && mkdir -p /etc/ssh/authorized_keys
COPY sshd_config /etc/ssh/sshd_config
COPY --chown=root:root --chmod=0600 ssh_host_ed25519_key /etc/ssh/ssh_host_ed25519_key
COPY --chown=root:root --chmod=0644 ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ed25519_key.pub
COPY --chown=root:root --chmod=0644 authorized_keys /etc/ssh/authorized_keys/apiaight
EXPOSE 2222
CMD ["/usr/sbin/sshd", "-D", "-e"]
