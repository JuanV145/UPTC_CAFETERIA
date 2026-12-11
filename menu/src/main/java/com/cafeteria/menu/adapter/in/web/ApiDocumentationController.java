package com.cafeteria.menu.adapter.in.web;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
public class ApiDocumentationController {

    @GetMapping("/swagger-ui")
    String swaggerUi() {
        return "redirect:/swagger-ui/index.html";
    }
}
