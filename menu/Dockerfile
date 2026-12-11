# syntax=docker/dockerfile:1

FROM eclipse-temurin:25-jdk-noble AS build

WORKDIR /workspace

COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN chmod +x mvnw \
    && ./mvnw --batch-mode --no-transfer-progress dependency:go-offline

COPY .docs/openapi.yaml .docs/openapi.yaml
COPY src/ src/
RUN ./mvnw --batch-mode --no-transfer-progress -DskipTests package

FROM eclipse-temurin:25-jre-noble AS runtime

RUN apt-get update \
    && apt-get install --yes --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 menu \
    && useradd --system --uid 10001 --gid menu --home-dir /app --shell /usr/sbin/nologin menu

WORKDIR /app

COPY --from=build --chown=10001:10001 /workspace/target/menu-service-*.jar app.jar

USER 10001:10001

EXPOSE 8081

HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
    CMD curl --fail --silent --show-error "http://127.0.0.1:${SERVER_PORT:-8081}/health" > /dev/null || exit 1

ENTRYPOINT ["java", "-jar", "/app/app.jar"]
