# Use the official Ubuntu image as the base OS
FROM ubuntu:22.04

# Prevent interactive prompts during installation
ENV DEBIAN_FRONTEND=noninteractive

# Install every runtime supported by the isolated execution endpoint.
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    g++ \
    default-jdk-headless \
    python3 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js for JavaScript support
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y nodejs

# Create a designated workspace folder inside the container
WORKDIR /workspace

# Set the default command to start a bash shell when the container boots
CMD ["/bin/bash"]
