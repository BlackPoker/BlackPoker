# syntax = docker/dockerfile:1.0-experimental

# ------------------------------
# Python（土台の Alpine で入る Python 3.8 では Sphinx 9 が動かないので、ソースから作る）
# ------------------------------
FROM blackpoker/blackpoker-doc-base:latest AS python-builder
RUN apk update && \
    apk del python3 py3-pip && \
    apk add --no-cache build-base libffi-dev openssl-dev zlib-dev bzip2-dev xz-dev linux-headers
RUN wget -q https://www.python.org/ftp/python/3.13.18/Python-3.13.18.tar.xz && \
    echo "abb0102e6d4ae027509bcb82327d9dd85515b44a3ba8ad538cfc5e9847029f68  Python-3.13.18.tar.xz" | sha256sum -c - && \
    tar xf Python-3.13.18.tar.xz && \
    cd Python-3.13.18 && \
    ./configure -q --prefix=/opt/python --with-ensurepip=install --disable-test-modules --without-static-libpython && \
    make -s -j"$(nproc)" && \
    make -s install

FROM blackpoker/blackpoker-doc-base:latest

# ------------------------------
# pip
# ------------------------------
# libffi は、土台に古い 3.2 が入っている。版を書かないと上がらず、Python の ctypes が読めない
RUN apk update && \
    apk del python3 py3-pip && \
    apk add --no-cache "libffi>=3.3" libssl1.1 libcrypto1.1 zlib libbz2 xz-libs
COPY --from=python-builder /opt/python /opt/python
ENV PATH="/opt/python/bin:${PATH}"
# 要るライブラリがそろっているかを、ここで確かめる
RUN python3 -c "import bz2, ctypes, lzma, ssl, zlib"

COPY ./requirements.txt .
RUN pip3 install -I -q -r requirements.txt

# ------------------------------
# source
# ------------------------------
WORKDIR /
RUN mkdir source && \
 chown 1000:1000 source && \
 chmod 777 source

COPY source/ source/

# ------------------------------
# 実行設定
# ------------------------------
RUN apk add --no-cache make && \
    tlmgr update --self && \
    tlmgr install pxrubrica
COPY ./docker-build.sh .

# ------------------------------
# 出力設定
# ------------------------------
VOLUME /docs

USER 1000:1000

# sphinx-build -b html ./source ./docs

# RUN echo "#!/bin/bash\nsphinx-build -b html ./source ./docs" > /build.sh


CMD ["sh","docker-build.sh"]

# docker build --pull --rm -f "Dockerfile" -t blackpoker-doc:latest "."
# docker run --rm -it -v `pwd`/docs:/docs blackpoker-doc:latest
