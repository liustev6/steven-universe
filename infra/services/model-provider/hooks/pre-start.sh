# model-provider pre-start hook. Sourced by infra/deployment/deploy-target.sh after the image is
# pulled and before the container is (re)started. Available: the lib.sh helpers (step/ok/info/die/
# quiet) and $SRC $SVC_DIR $CFG $SHA $SHORT $IMAGE.
#
# What only model-provider needs: the folder of your ChatGPT login (model-provider.md MP9), owned by
# the service's uid 10001. The login itself is restored from OpenBao by the service, never by a deploy.

step "model-provider: the login's folder"

install -d -m 755 -o 0 -g 0 /var/lib/model-provider
install -d -m 700 -o 10001 -g 10001 /var/lib/model-provider/codex-home
ok "/var/lib/model-provider/codex-home (10001, 700)"
