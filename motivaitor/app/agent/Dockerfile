FROM eclipse-temurin:25-jdk-alpine AS dev
WORKDIR /app

RUN apk add --no-cache inotify-tools curl bash \
    && addgroup -S -g 10001 app && adduser -S -u 10001 -G app app

COPY .mvn/ .mvn/
COPY mvnw pom.xml docker-dev.sh ./
RUN chmod +x mvnw docker-dev.sh && ./mvnw dependency:go-offline -q || true

COPY src/ src/

EXPOSE 8082
ENTRYPOINT ["./docker-dev.sh"]

FROM eclipse-temurin:25-jdk-alpine AS build
WORKDIR /app

COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN chmod +x mvnw && ./mvnw dependency:go-offline -q
COPY src/ src/
RUN ./mvnw package -DskipTests -q

FROM eclipse-temurin:25-jre-alpine AS prod
WORKDIR /app
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
COPY --from=build /app/target/*.jar app.jar
USER app
EXPOSE 8082
ENTRYPOINT ["java", "-jar", "app.jar"]
