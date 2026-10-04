FROM maven:3.9.11-eclipse-temurin-17-alpine AS build
WORKDIR /build
COPY pom.xml ./
RUN mvn -B -q dependency:go-offline
COPY src ./src
RUN mvn -B -q -DskipTests package

FROM eclipse-temurin:17-jre-alpine
RUN apk upgrade --no-cache \
    && apk add --no-cache curl \
    && addgroup -S cadviewer \
    && adduser -S -G cadviewer cadviewer
WORKDIR /app
COPY --from=build /build/target/backend-*.jar app.jar
USER cadviewer
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-XX:+UseG1GC", "-Djava.security.egd=file:/dev/urandom", "-jar", "/app/app.jar"]
