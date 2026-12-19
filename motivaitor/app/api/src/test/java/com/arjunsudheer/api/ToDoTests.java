package com.arjunsudheer.api;

import com.microsoft.playwright.*;
import com.microsoft.playwright.options.AriaRole;
import org.junit.jupiter.api.*;

import java.time.LocalDate;

import static com.microsoft.playwright.assertions.PlaywrightAssertions.assertThat;

public class ToDoTests {
    static Playwright playwright;
    static Browser browser;
    BrowserContext context;
    Page page;
    String currentGroupName;

    private static final String BASE_URL = "http://localhost:3000";

    @BeforeAll
    static void launchBrowser() {
        playwright = Playwright.create();
        browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true));
    }

    @AfterAll
    static void closeBrowser() {
        if (playwright != null) playwright.close();
    }

    @BeforeEach
    void setup() {
        context = browser.newContext();
        page = context.newPage();
        page.navigate(BASE_URL);
        page.getByRole(AriaRole.NAVIGATION,
                new Page.GetByRoleOptions().setName("Your lists"))
                .getByText("My Tasks").waitFor();
        currentGroupName = null;
    }

    @AfterEach
    void tearDown() {
        if (currentGroupName != null) {
            try {
                Locator navigation = page.getByRole(AriaRole.NAVIGATION,
                        new Page.GetByRoleOptions().setName("Your lists"));
                Locator group = navigation.getByText(currentGroupName);
                if (group.isVisible()) {
                    navigation.getByLabel("Delete " + currentGroupName).click();
                }
            } catch (Exception e) {
                System.out.println("Cleanup skipped: " + e.getMessage());
            }
        }
        if (context != null) context.close();
    }

    private void createAndSelectUniqueGroup() {
        currentGroupName = "Test Project " + System.currentTimeMillis();
        page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("New list")).click();
        page.getByPlaceholder("For example, Personal").fill(currentGroupName);
        page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Create list")).click();

        Locator navigation = page.getByRole(AriaRole.NAVIGATION,
                new Page.GetByRoleOptions().setName("Your lists"));
        navigation.getByText(currentGroupName).click();
    }

    private void submitTaskModal() {
        Locator modal = page.getByRole(AriaRole.DIALOG,
                new Page.GetByRoleOptions().setName("Create a task"));
        modal.getByRole(AriaRole.BUTTON, new Locator.GetByRoleOptions().setName("Create task"))
                .click();
        assertThat(modal).not().isVisible();
    }

    @Test
    @DisplayName("POST /addToDoList - Create a new list")
    void shouldCreateNewGroup() {
        createAndSelectUniqueGroup();
        assertThat(page.getByRole(AriaRole.NAVIGATION,
                new Page.GetByRoleOptions().setName("Your lists")).getByText(currentGroupName)).isVisible();
    }

    @Test
    @DisplayName("GET /getToDoLists - Verify default list load")
    void shouldLoadDefaultList() {
        assertThat(page.getByRole(AriaRole.NAVIGATION,
                new Page.GetByRoleOptions().setName("Your lists")).getByText("My Tasks")).isVisible();
    }

    @Test
    @DisplayName("POST /addToDoItem - Add a new task")
    void shouldAddTask() {
        createAndSelectUniqueGroup();
        String taskName = "New Task " + System.currentTimeMillis();
        page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Add task")).click();
        page.getByLabel("Task name").fill(taskName);
        page.getByLabel("Due date").fill(LocalDate.now().plusDays(1).toString());
        submitTaskModal();
        assertThat(page.getByLabel("Task name: " + taskName)).isVisible();
    }

    @Test
    @DisplayName("PATCH /updateToDoItem - Complete a task")
    void shouldMarkTaskAsComplete() {
        createAndSelectUniqueGroup();
        String taskName = "Task to Finish " + System.currentTimeMillis();
        page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Add task")).click();
        page.getByLabel("Task name").fill(taskName);
        page.getByLabel("Due date").fill("2030-12-31");
        submitTaskModal();

        page.getByLabel("Mark as complete").click();

        assertThat(page.getByRole(AriaRole.HEADING,
                new Page.GetByRoleOptions().setName("Completed"))).isVisible();
        assertThat(page.getByLabel("Task name: " + taskName)).isVisible();
    }

    @Test
    @DisplayName("DELETE /deleteCompletedToDoItems - Clear finished tasks")
    void shouldClearAllCompleted() {
        createAndSelectUniqueGroup();
        String taskName = "Disposable Task " + System.currentTimeMillis();
        page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Add task")).click();
        page.getByLabel("Task name").fill(taskName);
        page.getByLabel("Due date").fill("2030-12-31");
        submitTaskModal();

        page.getByLabel("Mark as complete").click();
        page.getByRole(AriaRole.HEADING, new Page.GetByRoleOptions().setName("Completed")).waitFor();
        page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Clear")).click();

        assertThat(page.getByLabel("Task name: " + taskName)).not().isVisible();
    }

    @Test
    @DisplayName("DELETE /deleteToDoList - Remove a list")
    void shouldDeleteGroup() {
        createAndSelectUniqueGroup();
        String groupToDelete = currentGroupName;
        currentGroupName = null;

        Locator navigation = page.getByRole(AriaRole.NAVIGATION,
                new Page.GetByRoleOptions().setName("Your lists"));
        navigation.getByLabel("Delete " + groupToDelete).click();

        assertThat(navigation.getByText(groupToDelete)).not().isVisible();
    }
}
