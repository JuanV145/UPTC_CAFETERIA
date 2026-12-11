package com.cafeteria.menu.adapter.in.security;

import java.util.UUID;

record TrustedUser(UUID id, TrustedRole role) {}
